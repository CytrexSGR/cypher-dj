"""Unit names of the preparation run and the argument lists of its transient units: the slice, the page's "start now" runner and one child per stage.

The run that works on its own is the installed service `cypherdj-vorbereitung` with its timer (`djk/units/`, installed by `service.py`): it runs
while the computer is on, at the lowest priority, and waits at the silence gate (`quiet.py`). Pure functions build the argument lists and start
nothing (`kind.py` starts the children). `python3 -m vorbereitung.unit jetzt|stand` is the command line the page area calls.
Decision 1 of the plan: every child is its own transient service inside one slice, never a `--scope` (a scope started from a service becomes a
sibling under `app.slice`, outside the service's cgroup, so no stop, limit or time limit of the runner would reach it). Nothing here installs or
enables anything. A test instance has the suffix `-<i>` on every unit and slice name (the slice of the live studio is the same name without it).
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

_INSTANZ = re.compile(r"[a-z][a-z0-9]{0,7}")
_LAEUFER = ("jetzt",)                   # the transient runner unit of "start now"

SCHEIBE_GEWICHT = 10                    # CPUWeight of the slice and of every unit in it: the studio's own work always wins
SCHEIBE_SPEICHER = "28G"                # three children of 8G plus the runner
KIND_GEWICHT = 10
KIND_NICE = 19
KIND_STOP_S = 3                         # TimeoutStopSec: SIGTERM, then SIGKILL after this many seconds
LAEUFER_SPEICHER = "2G"
LAEUFER_STOP_S = 15                     # TimeoutStopSec of the runner: it ends its children (3 s each) and writes its state first
JOBS_VORGABE = 1                        # one track at a time: the run works beside everything else on the computer
JOBS_MAX = 3                            # three children of 8G fit the 28G slice
DJK = Path(__file__).resolve().parents[1]


def _suffix(instanz: str) -> str:
    """"" for the live studio, "-<i>" for a test instance."""
    if instanz == "":
        return ""
    if not isinstance(instanz, str) or not _INSTANZ.fullmatch(instanz):
        raise ValueError(f"bad instance name: {instanz!r}")
    return "-" + instanz


def scheibe(instanz: str = "") -> str:
    return f"cypherdj-vorbereitung{_suffix(instanz)}.slice"


def dienst_einheit(instanz: str = "") -> str:
    """Name (without ".service" / ".timer") of the installed runner: `cypherdj-vorbereitung[-<i>]`."""
    return f"cypherdj-vorbereitung{_suffix(instanz)}"


def laeufer_einheit(art: str, instanz: str = "") -> str:
    """Name of the transient runner unit without ".service": `cypherdj-vorbereitung-jetzt[-<i>]`."""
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
    # systemd expands `$$` and `${x}` in the words behind the program of a service: a library path has to arrive as it is
    return a + _umgebung(umgebung) + _eigenschaften(eig) + ["--", befehl[0], *(w.replace("$", "$$") for w in befehl[1:])]


def laeufer_argumente(art: str, befehl: list[str], *, instanz: str = "", cwd: str | None = None,
                      umgebung: dict[str, str] | None = None) -> list[str]:
    """`systemd-run` arguments for the transient runner unit (not waited for): it lies in the same slice as its children."""
    if not befehl:
        raise ValueError("a runner needs a command")
    eig = [f"CPUWeight={SCHEIBE_GEWICHT}", f"Nice={KIND_NICE}", "IOSchedulingClass=idle", f"MemoryMax={LAEUFER_SPEICHER}", "MemorySwapMax=0",
           f"TimeoutStopSec={LAEUFER_STOP_S}"]
    a = ["systemd-run", "--user", "--collect", f"--slice={scheibe(instanz)}", f"--unit={laeufer_einheit(art, instanz)}"]
    if cwd:
        a.append(f"--working-directory={cwd}")
    return a + _umgebung(umgebung) + _eigenschaften(eig) + ["--"] + list(befehl)


def jetzt_argumente(jobs: int = JOBS_VORGABE, *, instanz: str = "", python: str | None = None, cwd: str | None = None,
                    umgebung: dict[str, str] | None = None) -> list[str]:
    """The page's "start now": its own runner unit `cypherdj-vorbereitung-jetzt[-<i>]`; it ends when the queue is empty."""
    if isinstance(jobs, bool) or not isinstance(jobs, int) or not 1 <= jobs <= JOBS_MAX:
        raise ValueError(f"jobs must be a whole number from 1 to {JOBS_MAX}: {jobs!r}")
    befehl = [python or sys.executable, "-m", "vorbereitung", "lauf", "--jobs", str(jobs)]
    return laeufer_argumente("jetzt", befehl, instanz=instanz, cwd=cwd or str(DJK), umgebung=umgebung)


# --- asking and starting ---------------------------------------------------------------------------------------------------------------------

class Systemd:
    """The real unit seam: `systemctl --user` and `systemd-run --user`."""

    def timer_aktiv(self, name: str) -> bool:
        try:
            r = subprocess.run(["systemctl", "--user", "is-active", name], capture_output=True, text=True, timeout=15)
        except (OSError, subprocess.SubprocessError):
            return False
        return r.stdout.strip() in ("active", "waiting")

    def fuehre_aus(self, args: list[str]) -> tuple[int, str]:
        try:
            r = subprocess.run(args, capture_output=True, text=True, timeout=30)
        except (OSError, subprocess.SubprocessError) as e:
            return 127, f"{type(e).__name__}: {e}"[:160]
        return r.returncode, (r.stderr or r.stdout).strip()[-160:]


def _eigene_instanz(instanz: str, env) -> None:
    """A process of test instance `<i>` may only act on units of that instance: the live name (and any other instance's) is refused."""
    e = (os.environ if env is None else env).get("CYPHERDJ_INSTANZ", "") or ""
    _suffix(instanz)
    if e != "" and instanz != e:
        raise ValueError(f"instance {e!r} must not touch the units of instance {instanz!r}")


def _umgebung_des_laeufers(instanz: str, env) -> dict[str, str]:
    e = os.environ if env is None else env
    u = {k: v for k, v in e.items() if (k in ("PATH", "LANG", "LC_ALL") or k.startswith("CYPHERDJ_")) and v}
    if instanz:
        u["CYPHERDJ_INSTANZ"] = instanz
    return u


def starte_jetzt(instanz: str = "", *, seam=None, jobs: int = JOBS_VORGABE, python: str | None = None, cwd: str | None = None, env=None) -> dict:
    """The page's "start now": starts `cypherdj-vorbereitung-jetzt[-<i>]` (a second start while it runs fails in systemd: the name is taken)."""
    _eigene_instanz(instanz, env)
    seam = seam or Systemd()
    args = jetzt_argumente(jobs, instanz=instanz, python=python, cwd=cwd, umgebung=_umgebung_des_laeufers(instanz, env))
    rc, text = seam.fuehre_aus(args)
    name = laeufer_einheit("jetzt", instanz)
    return {"zustand": "gestartet", "einheit": name} if rc == 0 else {"zustand": "fehler", "einheit": name, "grund": f"systemd-run rc {rc}: {text}"}


def cli(argv: list[str], *, seam=None) -> int:
    """`python3 -m vorbereitung.unit jetzt|stand`: one JSON line on stdout; the instance is the process's CYPHERDJ_INSTANZ."""
    befehl = argv[0] if argv else ""
    instanz = os.environ.get("CYPHERDJ_INSTANZ", "") or ""
    try:
        if befehl == "jetzt" and len(argv) in (1, 3) and (len(argv) == 1 or argv[1] == "--jobs"):
            a = starte_jetzt(instanz, seam=seam, jobs=int(argv[2]) if len(argv) == 3 else JOBS_VORGABE)
        elif befehl == "stand" and len(argv) == 1:
            name = dienst_einheit(instanz)
            a = {"einheit": name, "geplant": (seam or Systemd()).timer_aktiv(name + ".timer"), "jobs": JOBS_VORGABE}
        else:
            print("usage: python3 -m vorbereitung.unit jetzt [--jobs N] | stand", file=sys.stderr)
            return 2
    except (ValueError, KeyError) as e:
        print(f"vorbereitung.unit: {e}", file=sys.stderr)
        return 2
    print(json.dumps(a))
    return 0 if a.get("zustand") != "fehler" else 1


if __name__ == "__main__":
    sys.exit(cli(sys.argv[1:]))
