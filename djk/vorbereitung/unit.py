"""Argument lists of the transient units of the preparation run: the slice, the runner, its calendar timer and one child per stage.

Pure functions build the argument lists and start nothing (`kind.py` starts the children). The one place that starts a runner timer is `planen()`,
through a seam (`Systemd` for real, a fake in tests); it is idempotent and refuses to act on a unit name that does not belong to the caller's
instance. `python3 -m vorbereitung.unit planen|entplanen|jetzt|stand` is the command line the page area calls (task 13).
Decision 1 of the plan: every child is its own transient service inside one slice, never a `--scope` (a scope started from a service becomes a
sibling under `app.slice`, outside the service's cgroup, so no stop, limit or time limit of the runner would reach it). Nothing is installed or
enabled. A test instance has the suffix `-<i>` on every unit and slice name (the slice of the live studio is the same name without it).
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path

from . import paths as pfade

_INSTANZ = re.compile(r"[a-z][a-z0-9]{0,7}")
_LAEUFER = ("nacht", "jetzt")           # the runner units: the night run and "start now"

SCHEIBE_GEWICHT = 10                    # CPUWeight of the slice and of every unit in it: the studio's own work always wins
SCHEIBE_SPEICHER = "28G"                # three children of 8G plus the runner
KIND_GEWICHT = 10
KIND_NICE = 19
KIND_STOP_S = 3                         # TimeoutStopSec: SIGTERM, then SIGKILL after this many seconds
LAEUFER_SPEICHER = "2G"
LAEUFER_STOP_S = 15                     # TimeoutStopSec of the runner: it ends its children (3 s each) and writes its state first
NACHT = "nacht.json"                    # config of the night window, in the state folder: {"von": "01:00", "bis": "08:00", "jobs": 3}
GNADE_S = 300                           # the runner unit lives this long past the window end (`RuntimeMaxSec` = window + grace): the runner ends itself at
                                        # the end, stops its children and writes `ende`; the backstop must not hit that very moment (night 2026-12-10)
JOBS_MAX = 3                            # three children of 8G fit the 28G slice
_UHRZEIT = re.compile(r"([01]\d|2[0-3]):[0-5]\d")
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
                      umgebung: dict[str, str] | None = None, kalender: str | None = None) -> list[str]:
    """`systemd-run` arguments for the runner unit (not waited for): it lies in the same slice as its children. `zeitlimit_s` is the window's
    length; the backstop `RuntimeMaxSec` is that plus `GNADE_S`, so the runner's own end at the window end is never cut off by systemd.
    `kalender` (a systemd calendar expression) makes the same call a transient timer that starts the runner."""
    if not befehl:
        raise ValueError("a runner needs a command")
    eig = [f"CPUWeight={SCHEIBE_GEWICHT}", f"Nice={KIND_NICE}", "IOSchedulingClass=idle", f"MemoryMax={LAEUFER_SPEICHER}", "MemorySwapMax=0",
           f"TimeoutStopSec={LAEUFER_STOP_S}"]
    if zeitlimit_s:
        eig.append(f"RuntimeMaxSec={int(zeitlimit_s) + GNADE_S}")
    a = ["systemd-run", "--user", "--collect", f"--slice={scheibe(instanz)}", f"--unit={laeufer_einheit(art, instanz)}"]
    if kalender:
        a += [f"--on-calendar={kalender}", "--timer-property=AccuracySec=1s"]
    if cwd:
        a.append(f"--working-directory={cwd}")
    return a + _umgebung(umgebung) + _eigenschaften(eig) + ["--"] + list(befehl)


# --- the night window ------------------------------------------------------------------------------------------------------------------------

def _minuten(uhrzeit: str) -> int:
    return int(uhrzeit[:2]) * 60 + int(uhrzeit[3:])


@dataclass(frozen=True)
class Nacht:
    """The window in which the night run may work and how many tracks it prepares at once. Question 3 of the plan: 01:00 to 08:00, three jobs."""
    von: str = "01:00"
    bis: str = "08:00"
    jobs: int = 3

    def __post_init__(self):
        for w in (self.von, self.bis):
            if not isinstance(w, str) or not _UHRZEIT.fullmatch(w):
                raise ValueError(f"bad time of day (HH:MM): {w!r}")
        if self.von == self.bis:
            raise ValueError("the window must not be empty")
        if isinstance(self.jobs, bool) or not isinstance(self.jobs, int) or not 1 <= self.jobs <= JOBS_MAX:
            raise ValueError(f"jobs must be a whole number from 1 to {JOBS_MAX}: {self.jobs!r}")

    @property
    def kreuzt_mitternacht(self) -> bool:
        return _minuten(self.von) > _minuten(self.bis)

    @property
    def dauer_s(self) -> int:
        return ((_minuten(self.bis) - _minuten(self.von)) % 1440) * 60


def lade_nacht(ordner: Path) -> Nacht:
    """The night window from `nacht.json` in the state folder. A missing, damaged or invalid file gives the defaults: it never stops the night."""
    try:
        d = json.loads((Path(ordner) / NACHT).read_text(encoding="utf-8"))
        return Nacht(**{k: d[k] for k in ("von", "bis", "jobs") if k in d}) if isinstance(d, dict) else Nacht()
    except (OSError, ValueError, TypeError):
        return Nacht()


def _uhr(t: datetime, uhrzeit: str) -> datetime:
    return t.replace(hour=int(uhrzeit[:2]), minute=int(uhrzeit[3:]), second=0, microsecond=0)


def naechster_start(nacht: Nacht, jetzt: datetime) -> datetime:
    """The next start of the window strictly after `jetzt`."""
    t = _uhr(jetzt, nacht.von)
    return t if t > jetzt else t + timedelta(days=1)


def _iso_minute(t: datetime) -> str:
    return t.strftime("%Y-%m-%dT%H:%M")


def _lauf_befehl(python: str, jobs: int, bis: str, nacht: bool) -> list[str]:
    return [python, "-m", "vorbereitung", "lauf"] + (["--nacht"] if nacht else []) + ["--jobs", str(jobs), "--bis", bis]


def nacht_argumente(nacht: Nacht, *, instanz: str = "", python: str | None = None, cwd: str | None = None, umgebung: dict[str, str] | None = None,
                    befehl: list[str] | None = None) -> list[str]:
    """The runner unit of the night, started now: `--bis` is the window end (that time today), `RuntimeMaxSec` the window length plus the grace period."""
    return laeufer_argumente("nacht", befehl or _lauf_befehl(python or sys.executable, nacht.jobs, nacht.bis, True), instanz=instanz,
                             zeitlimit_s=nacht.dauer_s, cwd=cwd or str(DJK), umgebung=umgebung)


def zeitplan_argumente(nacht: Nacht, *, instanz: str = "", python: str | None = None, cwd: str | None = None, umgebung: dict[str, str] | None = None,
                       befehl: list[str] | None = None, kalender: str | None = None, einmal_ab: datetime | None = None) -> list[str]:
    """The same call as `nacht_argumente` with a calendar: a transient timer that repeats every day at the window start. A window across midnight
    cannot repeat (`--bis HH:MM` is that time today): it is a single occurrence at `einmal_ab` with the absolute end, re-armed by `planen()`.
    `befehl` and `kalender` replace the command and the calendar (tests)."""
    if nacht.kreuzt_mitternacht and einmal_ab is None and kalender is None:
        raise ValueError("a window across midnight needs a single occurrence (einmal_ab)")
    python = python or sys.executable
    if einmal_ab is not None:
        ende = einmal_ab + timedelta(seconds=nacht.dauer_s)
        kal, cmd = einmal_ab.strftime("%Y-%m-%d %H:%M:00"), _lauf_befehl(python, nacht.jobs, _iso_minute(ende), True)
    else:
        kal, cmd = f"*-*-* {nacht.von}", _lauf_befehl(python, nacht.jobs, nacht.bis, True)
    return laeufer_argumente("nacht", befehl or cmd, instanz=instanz, zeitlimit_s=nacht.dauer_s, cwd=cwd or str(DJK), umgebung=umgebung,
                             kalender=kalender or kal)


def jetzt_argumente(nacht: Nacht, *, instanz: str = "", python: str | None = None, cwd: str | None = None, umgebung: dict[str, str] | None = None,
                    jetzt: datetime | None = None, bis: datetime | None = None) -> list[str]:
    """The page's "start now": its own runner unit `cypherdj-vorbereitung-jetzt[-<i>]`, no timer. It ends at the next window end (or `bis`), given as
    the absolute form because the evening runs across midnight; `RuntimeMaxSec` is the time until then plus the grace period."""
    t = jetzt or datetime.now()
    ende = bis if bis is not None else (lambda e: e if e > t else e + timedelta(days=1))(_uhr(t, nacht.bis))
    if ende <= t:
        raise ValueError("the end of the run lies in the past")
    sekunden = int((ende - t).total_seconds() + 0.999)
    return laeufer_argumente("jetzt", _lauf_befehl(python or sys.executable, nacht.jobs, _iso_minute(ende), False), instanz=instanz, zeitlimit_s=sekunden,
                             cwd=cwd or str(DJK), umgebung=umgebung)


# --- arming the timer ------------------------------------------------------------------------------------------------------------------------

class Systemd:
    """The real unit seam: `systemctl --user` and `systemd-run --user`. Nothing is installed or enabled."""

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

    def stoppe(self, name: str) -> tuple[int, str]:
        return self.fuehre_aus(["systemctl", "--user", "stop", name])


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


def planen(instanz: str = "", *, seam=None, nacht: Nacht | None = None, python: str | None = None, cwd: str | None = None, env=None,
           jetzt: datetime | None = None) -> dict:
    """Arms the night timer when it does not exist (idempotent; the transient timer is gone after a reboot or a restart of the user manager).
    Answers `{zustand: geplant | vorhanden | fehler, einheit, ...}`. Measured on 2026-12-08 on a user manager of this kind: a transient calendar
    timer fires again on its own and stays after its service has ended (`--collect`), so a window within one day is armed once as `*-*-* HH:MM`;
    a window across midnight is armed as the next single occurrence and re-armed by the next call."""
    _eigene_instanz(instanz, env)
    seam = seam or Systemd()
    n = nacht or lade_nacht(pfade.zustand_ordner(instanz, env))
    name = laeufer_einheit("nacht", instanz)
    antwort = {"einheit": name, "von": n.von, "bis": n.bis, "jobs": n.jobs}
    if seam.timer_aktiv(name + ".timer"):
        return {"zustand": "vorhanden", **antwort}
    t = jetzt or datetime.now()
    umg = _umgebung_des_laeufers(instanz, env)
    if n.kreuzt_mitternacht:
        start = naechster_start(n, t)
        args = zeitplan_argumente(n, instanz=instanz, python=python, cwd=cwd, umgebung=umg, einmal_ab=start)
        antwort["naechster"] = _iso_minute(start)
    else:
        args = zeitplan_argumente(n, instanz=instanz, python=python, cwd=cwd, umgebung=umg)
        antwort["naechster"] = _iso_minute(naechster_start(n, t))
    rc, text = seam.fuehre_aus(args)
    return {"zustand": "geplant", **antwort} if rc == 0 else {"zustand": "fehler", **antwort, "grund": f"systemd-run rc {rc}: {text}"}


def entplanen(instanz: str = "", *, seam=None, env=None) -> dict:
    """Stops the night timer (a running night run is not touched)."""
    _eigene_instanz(instanz, env)
    seam = seam or Systemd()
    name = laeufer_einheit("nacht", instanz)
    if not seam.timer_aktiv(name + ".timer"):
        return {"zustand": "nicht_geplant", "einheit": name}
    rc, text = seam.stoppe(name + ".timer")
    return {"zustand": "aus", "einheit": name} if rc == 0 else {"zustand": "fehler", "einheit": name, "grund": f"systemctl rc {rc}: {text}"}


def starte_jetzt(instanz: str = "", *, seam=None, nacht: Nacht | None = None, python: str | None = None, cwd: str | None = None, env=None,
                 jetzt: datetime | None = None, bis: datetime | None = None) -> dict:
    """The page's "start now": starts `cypherdj-vorbereitung-jetzt[-<i>]` (a second start while it runs fails in systemd: the name is taken)."""
    _eigene_instanz(instanz, env)
    seam = seam or Systemd()
    n = nacht or lade_nacht(pfade.zustand_ordner(instanz, env))
    args = jetzt_argumente(n, instanz=instanz, python=python, cwd=cwd, umgebung=_umgebung_des_laeufers(instanz, env), jetzt=jetzt, bis=bis)
    rc, text = seam.fuehre_aus(args)
    name = laeufer_einheit("jetzt", instanz)
    return {"zustand": "gestartet", "einheit": name} if rc == 0 else {"zustand": "fehler", "einheit": name, "grund": f"systemd-run rc {rc}: {text}"}


def cli(argv: list[str], *, seam=None) -> int:
    """`python3 -m vorbereitung.unit planen|entplanen|jetzt|stand`: one JSON line on stdout; the instance is the process's CYPHERDJ_INSTANZ."""
    befehl = argv[0] if argv else ""
    instanz = os.environ.get("CYPHERDJ_INSTANZ", "") or ""
    try:
        if befehl == "planen" and len(argv) == 1:
            a = planen(instanz, seam=seam)
        elif befehl == "entplanen" and len(argv) == 1:
            a = entplanen(instanz, seam=seam)
        elif befehl == "jetzt" and len(argv) in (1, 3) and (len(argv) == 1 or argv[1] == "--jobs"):
            n = lade_nacht(pfade.zustand_ordner(instanz))
            if len(argv) == 3:   # the page asks for its own job count; Nacht checks the range
                n = Nacht(von=n.von, bis=n.bis, jobs=int(argv[2]))
            a = starte_jetzt(instanz, seam=seam, nacht=n)
        elif befehl == "stand" and len(argv) == 1:
            n = lade_nacht(pfade.zustand_ordner(instanz))
            name = laeufer_einheit("nacht", instanz)
            a = {"einheit": name, "geplant": (seam or Systemd()).timer_aktiv(name + ".timer"), "von": n.von, "bis": n.bis, "jobs": n.jobs}
        else:
            print("usage: python3 -m vorbereitung.unit planen | entplanen | jetzt [--jobs N] | stand", file=sys.stderr)
            return 2
    except (ValueError, KeyError) as e:
        print(f"vorbereitung.unit: {e}", file=sys.stderr)
        return 2
    print(json.dumps(a))
    return 0 if a.get("zustand") != "fehler" else 1


if __name__ == "__main__":
    sys.exit(cli(sys.argv[1:]))
