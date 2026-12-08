"""Argument lists of the transient units of the preparation run: the slice, the runner and one child per stage.

Pure functions: they build argument lists and start nothing (`kind.py` starts the children, the page area starts the runner and its timer).
Decision 1 of the plan: every child is its own transient service inside one slice, never a `--scope` (a scope started from a service becomes a
sibling under `app.slice`, outside the service's cgroup, so no stop, limit or time limit of the runner would reach it). Nothing is installed or
enabled. A test instance has the suffix `-<i>` on every unit and slice name (the slice of the live studio is the same name without it).
"""
from __future__ import annotations

import re

_INSTANZ = re.compile(r"[a-z][a-z0-9]{0,7}")
_LAEUFER = ("nacht", "jetzt")           # the runner units: the night run and "start now"

SCHEIBE_GEWICHT = 10                    # CPUWeight of the slice and of every unit in it: the studio's own work always wins
SCHEIBE_SPEICHER = "28G"                # three children of 8G plus the runner
KIND_GEWICHT = 10
KIND_NICE = 19
KIND_STOP_S = 3                         # TimeoutStopSec: SIGTERM, then SIGKILL after this many seconds
LAEUFER_SPEICHER = "2G"


def _suffix(instanz: str) -> str:
    """"" for the live studio, "-<i>" for a test instance."""
    if instanz == "":
        return ""
    if not isinstance(instanz, str) or not _INSTANZ.fullmatch(instanz):
        raise ValueError(f"bad instance name: {instanz!r}")
    return "-" + instanz


def scheibe(instanz: str = "") -> str:
    return f"cypherdj-vorbereitung{_suffix(instanz)}.slice"


def laeufer_einheit(art: str, instanz: str = "") -> str:
    """Name of the runner unit without ".service": `cypherdj-vorbereitung-nacht[-<i>]` or `...-jetzt[-<i>]`."""
    if art not in _LAEUFER:
        raise ValueError(f"unknown runner kind: {art!r}")
    return f"cypherdj-vorbereitung-{art}{_suffix(instanz)}"


def kind_einheit(nr: int, instanz: str = "") -> str:
    """Name of the child unit without ".service": `cypherdj-vorbereitung-kind-<n>[-<i>]`."""
    if not isinstance(nr, int) or isinstance(nr, bool) or nr < 0:
        raise ValueError(f"bad child number: {nr!r}")
    return f"cypherdj-vorbereitung-kind-{nr}{_suffix(instanz)}"


def scheibe_eigenschaften() -> list[str]:
    """The properties set once per run on the slice (`systemctl --user set-property --runtime`)."""
    return [f"CPUWeight={SCHEIBE_GEWICHT}", f"MemoryMax={SCHEIBE_SPEICHER}", "MemorySwapMax=0"]


def _eigenschaften(paare: list[str]) -> list[str]:
    aus: list[str] = []
    for p in paare:
        aus += ["-p", p]
    return aus


def _umgebung(umgebung: dict[str, str] | None) -> list[str]:
    return [f"--setenv={k}={v}" for k, v in (umgebung or {}).items()]


def kind_argumente(befehl: list[str], *, nr: int, instanz: str = "", speicher_mb: int, zeitlimit_s: int, cwd: str | None = None,
                   laeufer: str | None = None, umgebung: dict[str, str] | None = None) -> list[str]:
    """`systemd-run` arguments for one child: a transient service in the slice with a memory cap, no swap, the lowest CPU weight, nice 19, idle
    I/O and `RuntimeMaxSec` as the backstop that ends it even when its runner is gone. `laeufer` (the runner's unit name, with or without
    ".service") adds BindsTo, so stopping or killing the runner takes the child along. The command follows after "--": one argument per word."""
    if not befehl or not all(isinstance(w, str) for w in befehl):
        raise ValueError("a child needs a command (a list of strings)")
    if int(speicher_mb) < 1 or int(zeitlimit_s) < 1:
        raise ValueError("memory cap and time limit must be at least 1")
    eig = [f"MemoryMax={int(speicher_mb)}M", "MemorySwapMax=0", f"CPUWeight={KIND_GEWICHT}", f"Nice={KIND_NICE}", "IOSchedulingClass=idle",
           f"RuntimeMaxSec={int(zeitlimit_s)}", f"TimeoutStopSec={KIND_STOP_S}"]
    if laeufer:
        ziel = laeufer if laeufer.endswith(".service") else laeufer + ".service"
        eig += [f"BindsTo={ziel}", f"After={ziel}"]
    a = ["systemd-run", "--user", "--collect", "--wait", "--pipe", f"--slice={scheibe(instanz)}", f"--unit={kind_einheit(nr, instanz)}"]
    if cwd:
        a.append(f"--working-directory={cwd}")
    return a + _umgebung(umgebung) + _eigenschaften(eig) + ["--"] + list(befehl)


def laeufer_argumente(art: str, befehl: list[str], *, instanz: str = "", zeitlimit_s: int | None = None, cwd: str | None = None,
                      umgebung: dict[str, str] | None = None) -> list[str]:
    """`systemd-run` arguments for the runner unit (not waited for): it lies in the same slice as its children. `zeitlimit_s` is the window's
    end as a `RuntimeMaxSec` backstop."""
    if not befehl:
        raise ValueError("a runner needs a command")
    eig = [f"CPUWeight={SCHEIBE_GEWICHT}", f"Nice={KIND_NICE}", "IOSchedulingClass=idle", f"MemoryMax={LAEUFER_SPEICHER}", "MemorySwapMax=0",
           "TimeoutStopSec=10"]
    if zeitlimit_s:
        eig.append(f"RuntimeMaxSec={int(zeitlimit_s)}")
    a = ["systemd-run", "--user", "--collect", f"--slice={scheibe(instanz)}", f"--unit={laeufer_einheit(art, instanz)}"]
    if cwd:
        a.append(f"--working-directory={cwd}")
    return a + _umgebung(umgebung) + _eigenschaften(eig) + ["--"] + list(befehl)
