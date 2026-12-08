"""The silence gate of the preparation run: may the machine work now, or does the studio need it? Interface of task 10, rules of task 12.

The runner asks `pruefe(...)` every 2 s while a child runs and before every child start; the answer is a `Urteil` (`still`, and a short `grund`
when it is not: `pause`, `kern`, later `cdj`, `musik`). Music always wins: a gate that cannot tell counts as music.

What is in here is the strictest rule that exists today (the one of the key run): the pause file stops, and a running core unit counts as music
(`cypherdj-kern` for the live studio, `cypherdj-kern-<i>` for test instance `<i>`). Task 12 widens it (CDJ units, the page's flag in
`ruhe.json`, the 10 minute rule) behind the same two functions, so the runner does not change.
"""
from __future__ import annotations

import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from . import paths as pfade


@dataclass(frozen=True)
class Urteil:
    still: bool
    grund: str = ""     # "" when silent, else why not: "pause", "kern"


def kern_einheit(instanz: str = "") -> str:
    """The core unit of an instance: `cypherdj-kern` (live studio) or `cypherdj-kern-<i>` (test instance), not `@<i>`."""
    return "cypherdj-kern" + (f"-{instanz}" if instanz else "")


def kern_laeuft(einheit: str) -> bool:
    """True when the user manager reports the unit active. Without systemctl there is no unit, so no core."""
    try:
        r = subprocess.run(["systemctl", "--user", "is-active", einheit + ".service"], capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return False
    return r.stdout.strip() in ("active", "activating", "reloading")


def pruefe(instanz: str = "", *, pause: Path | None = None, kern_aktiv: Callable[[str], bool] | None = None) -> Urteil:
    """The gate. `pause`: the pause file (default: the state folder of the instance), `kern_aktiv`: seam for tests, takes the unit name."""
    datei = pause if pause is not None else pfade.dateien(instanz)["pause"]
    if datei.exists():
        return Urteil(False, "pause")
    if (kern_aktiv or kern_laeuft)(kern_einheit(instanz)):
        return Urteil(False, "kern")
    return Urteil(True)


def still(instanz: str = "", **kw) -> bool:
    return pruefe(instanz, **kw).still
