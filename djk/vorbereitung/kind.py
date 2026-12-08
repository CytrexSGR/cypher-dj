"""One child process per stage, capped and watched: the transient service of decision 1, or a plain child under `prlimit --as` where no user
manager exists (tests, a machine without systemd).

`starte` returns a `Kind`; `Kind.warte(stop)` watches it (time limit, hang, stop event) and answers an `Ergebnis`; `Kind.beende()` ends it
(`systemctl --user stop`: SIGTERM, SIGKILL after 3 s) and leaves no process behind. The slice that holds runner and children gets its caps once
per run (`scheibe_einrichten`) and is stopped as a whole by `stoppe_scheibe`. Reasons: `zeitlimit`, `haengt`, `speicher`, `abgebrochen`, `start: ...`,
else the last line of the child's error output cut to 160 characters (an exception type and its message), or `rc <n>`.

Never a `--scope` (see `unit.py`). Stdlib only: the child's own code lives elsewhere and nothing here imports it.
"""
from __future__ import annotations

import itertools
import os
import re
import shutil
import signal
import subprocess
import threading
import time
from collections import deque
from dataclasses import dataclass
from pathlib import Path

from . import unit

HAENGT_S = 60.0                  # a hang: this long without growing CPU time of the child
TAKT_S = 2.0                     # how often the CPU time is read (the stop event and the exit are looked at every 0.1 s)
ZEITLIMIT_VORGABE_S = 600        # time limit of a stage, `analyse` 20 minutes, the others 10 minutes
ZEITLIMIT_S = {"analyse": 1200}
CPU_SCHRITT_S = 0.05             # growth of CPU time that counts as "it works"
GRUND_MAX = 160
SCHWANZ_MAX = 8000               # tail of the child's output that is kept
BEENDEN_WARTE_S = 5.0

# environment handed to a unit child (the user manager does not pass ours on); everything named CYPHERDJ_* goes along
_UMGEBUNG = ("PATH", "LANG", "LC_ALL", "PYTHONPATH", "PYTHONUNBUFFERED", "HF_HOME", "TORCH_HOME", "XDG_CACHE_HOME", "XDG_CONFIG_HOME")
# lines of `systemd-run --wait` itself on its error output (the result line is read, none of them is the child's output)
_SD_ZEILE = re.compile(r"^(Running as unit: |Finished with result: |Main processes terminated with: |Service runtime: |CPU time consumed: |"
                       r"Memory peak: |Memory swap peak: |IO (read|written): |IP traffic (received|sent): |Received SIG)")
_ERGEBNIS = re.compile(r"^Finished with result: (\S+)", re.M)
_HAUPT = re.compile(r"^Main processes terminated with: code=(\w+)/status=(\S+)", re.M)
_START_FEHLER = re.compile(r"^Failed to (?:start|connect|create)[^\n]*", re.M)

_zaehler = itertools.count(1)
_zaehler_sperre = threading.Lock()


def zeitlimit_s(stufe: str) -> int:
    """Time limit of a stage in seconds: 20 minutes for `analyse`, 10 minutes for every other."""
    return ZEITLIMIT_S.get(stufe, ZEITLIMIT_VORGABE_S)


@dataclass(frozen=True)
class Ergebnis:
    status: str            # "ok", "fehler" or "abgebrochen" (ended on purpose or by a stop from outside)
    grund: str             # "" when ok
    sekunden: float
    rc: int | None
    ausgabe: str = ""      # tail of the child's standard output
    fehler: str = ""       # tail of the child's error output (without the messages of systemd-run)


class ScheibeFehler(RuntimeError):
    """The slice could not be set up as the plan relies on it (property not applied, `cpu` or `memory` not delegated)."""


def _sd(*args: str, timeout: float = 15.0) -> subprocess.CompletedProcess:
    return subprocess.run(["systemctl", "--user", *args], capture_output=True, text=True, timeout=timeout)


def benutzerverwaltung() -> bool:
    """True when `systemd-run --user` can work here: a user manager that is running (or degraded, as long as it answers)."""
    if not (shutil.which("systemd-run") and shutil.which("systemctl")):
        return False
    try:
        return _sd("is-system-running", timeout=5).stdout.strip() in ("running", "degraded")
    except (OSError, subprocess.SubprocessError):
        return False


def _bytes(wert: str) -> int:
    m = re.fullmatch(r"(\d+)([KMGT]?)", wert)
    return int(m.group(1)) * 1024 ** "_KMGT".index(m.group(2) or "_") if m else int(wert)


def _cgroup_pfad(einheit: str) -> Path | None:
    cg = _sd("show", "-p", "ControlGroup", "--value", einheit).stdout.strip()
    p = Path("/sys/fs/cgroup" + cg)
    return p if cg and p.is_dir() else None


def scheibe_einrichten(instanz: str = "") -> dict | None:
    """Starts the slice and sets its properties for this run (`CPUWeight=10`, `MemoryMax=28G`, `MemorySwapMax=0`, runtime only), then reads them
    back and checks that the user manager delegates `cpu` and `memory`. Raises `ScheibeFehler` otherwise. None without a user manager."""
    if not benutzerverwaltung():
        return None
    name = unit.scheibe(instanz)
    _sd("start", name)
    r = _sd("set-property", "--runtime", name, *unit.scheibe_eigenschaften())
    if r.returncode != 0:
        raise ScheibeFehler(f"set-property {name}: {r.stderr.strip()[:GRUND_MAX]}")
    werte = dict(z.split("=", 1) for z in _sd("show", "-p", "CPUWeight", "-p", "MemoryMax", "-p", "MemorySwapMax", name).stdout.split("\n") if "=" in z)
    soll = {"CPUWeight": unit.SCHEIBE_GEWICHT, "MemoryMax": _bytes(unit.SCHEIBE_SPEICHER), "MemorySwapMax": 0}
    ist = {k: int(werte[k]) if werte.get(k, "").isdigit() else werte.get(k) for k in soll}
    if ist != soll:
        raise ScheibeFehler(f"{name}: properties not applied, wanted {soll}, read back {ist}")
    pfad = _cgroup_pfad(name)
    try:
        regler = (pfad / "cgroup.controllers").read_text().split() if pfad else []
    except OSError:
        regler = []
    fehlt = [c for c in ("cpu", "memory") if c not in regler]
    if fehlt:
        raise ScheibeFehler(f"{name}: the user manager does not delegate {', '.join(fehlt)} (has: {' '.join(regler) or 'nothing'})")
    return {**ist, "regler": regler}


def stoppe_scheibe(instanz: str = "") -> None:
    """Stops the whole slice: every child and the runner in it. Quiet when the slice does not exist."""
    try:
        _sd("stop", unit.scheibe(instanz), timeout=30)
    except (OSError, subprocess.SubprocessError):
        pass


def scheibe_aufraeumen(instanz: str = "") -> None:
    """Stops the slice and removes its runtime properties (a run that is over, or a test)."""
    stoppe_scheibe(instanz)
    try:
        _sd("revert", unit.scheibe(instanz))
    except (OSError, subprocess.SubprocessError):
        pass


def _umgebung_der_einheit(extra: dict[str, str] | None) -> dict[str, str]:
    e = {k: v for k, v in os.environ.items() if k in _UMGEBUNG or k.startswith("CYPHERDJ_")}
    e.update(extra or {})
    return e


def _grund_aus(text: str, rc: int | None) -> str:
    zeilen = [z.strip() for z in text.splitlines() if z.strip()]
    return zeilen[-1][:GRUND_MAX] if zeilen else f"rc {rc}"


def _gruppen_cpu_s(pgid: int) -> float:
    """CPU seconds (own and of waited-for children) of every process of one process group, read from /proc."""
    tick = os.sysconf("SC_CLK_TCK")
    summe = 0
    for p in Path("/proc").iterdir():
        if not p.name.isdigit():
            continue
        try:
            s = (p / "stat").read_text()
        except OSError:
            continue
        f = s[s.rindex(")") + 2:].split()      # fields after the command name: state is f[0], pgrp f[2], utime f[11], stime f[12]
        if len(f) > 14 and int(f[2]) == pgid:
            summe += sum(int(x) for x in f[11:15])
    return summe / tick


class Kind:
    """A running child. Not built by hand: `starte`."""

    def __init__(self, befehl, speicher_mb, zeitlimit, cwd, instanz, laeufer, umgebung, modus, haengt_s, takt_s, eigene_frist_s, nr):
        self.befehl = list(befehl)
        self.modus = modus
        self.instanz = instanz
        self.einheit = unit.kind_einheit(nr, instanz) if modus == "einheit" else None
        self._haengt_s = haengt_s
        self._takt_s = takt_s
        self._frist_s = zeitlimit if eigene_frist_s is None else eigene_frist_s
        self._sperre = threading.Lock()
        self._beendet: str | None = None       # why we ended it: "zeitlimit", "haengt" or "abgebrochen"
        self._ende_laeuft = False
        self._start = time.monotonic()
        self._schwanz = {"aus": deque(maxlen=SCHWANZ_MAX), "fehler": deque(maxlen=SCHWANZ_MAX)}
        self._cgroup: Path | None = None
        self._proc: subprocess.Popen | None = None
        self._start_fehler: str | None = None
        self._leser: list[threading.Thread] = []
        erstes = self.befehl[0] if self.befehl else ""
        gefunden = os.access(erstes, os.X_OK) if os.sep in erstes else (modus == "einheit" or shutil.which(erstes) is not None)
        if not gefunden:    # the wrappers (nice, prlimit, systemd-run) would hide a missing program behind their own message
            self._start_fehler = f"start: {erstes}: not found or not executable"[:GRUND_MAX]
            return
        if modus == "einheit":
            args = unit.kind_argumente(self.befehl, nr=nr, instanz=instanz, speicher_mb=speicher_mb, zeitlimit_s=zeitlimit, cwd=cwd,
                                       laeufer=laeufer, umgebung=_umgebung_der_einheit(umgebung))
            env, kw = {**os.environ, "LC_ALL": "C"}, {}
        else:
            vor = ["prlimit", f"--as={int(speicher_mb) * 1024 * 1024}", "--"] if shutil.which("prlimit") else []
            args = (["nice", "-n", str(unit.KIND_NICE)] if shutil.which("nice") else []) + vor + self.befehl
            env, kw = {**os.environ, **(umgebung or {})}, {"cwd": cwd}
        try:
            self._proc = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env,
                                          start_new_session=True, **kw)
        except OSError as e:
            self._start_fehler = f"start: {type(e).__name__}: {e}"[:GRUND_MAX]
            return
        for strom, name in ((self._proc.stdout, "aus"), (self._proc.stderr, "fehler")):
            t = threading.Thread(target=self._lies, args=(strom, self._schwanz[name]), daemon=True)
            t.start()
            self._leser.append(t)

    @staticmethod
    def _lies(strom, schwanz: deque) -> None:
        try:
            for stueck in iter(lambda: strom.read1(4096), b""):
                schwanz.extend(stueck.decode("utf-8", "replace"))
        except (OSError, ValueError):
            pass

    @property
    def pid(self) -> int | None:
        return self._proc.pid if self._proc else None

    def laeuft(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def cpu_s(self) -> float | None:
        """CPU seconds used by the child so far: `cpu.stat` of its cgroup (unit mode) or the process group (plain mode); None while unknown."""
        if self._proc is None:
            return None
        if self.modus == "einheit":
            if self._cgroup is None:
                self._cgroup = _cgroup_pfad(self.einheit + ".service")
            try:
                for z in (self._cgroup / "cpu.stat").read_text().splitlines() if self._cgroup else ():
                    if z.startswith("usage_usec "):
                        return int(z.split()[1]) / 1e6
            except OSError:
                self._cgroup = None
            return None
        return _gruppen_cpu_s(self._proc.pid)

    def beende(self, grund: str = "abgebrochen") -> None:
        """Ends the child: `systemctl --user stop <unit>` (SIGTERM, SIGKILL after 3 s), or the process group in plain mode. Safe to call from
        another thread and more than once."""
        with self._sperre:
            if self._beendet is None:
                self._beendet = grund
            if self._ende_laeuft or self._proc is None:
                return
            self._ende_laeuft = True
        if self.modus == "einheit":
            for _ in range(6):
                if self._proc.poll() is not None:
                    break
                try:
                    if _sd("stop", self.einheit + ".service", timeout=15).returncode == 0:
                        break
                except (OSError, subprocess.SubprocessError):
                    pass
                time.sleep(0.2)     # the unit may not exist yet: systemd-run is still on its way
        else:
            self._signal(signal.SIGTERM)
        try:
            self._proc.wait(BEENDEN_WARTE_S if self.modus == "einheit" else unit.KIND_STOP_S)
        except subprocess.TimeoutExpired:
            self._signal(signal.SIGKILL)
            self._proc.kill()
            self._proc.wait()
        self._signal(signal.SIGKILL)    # whatever the child left in its group

    def _signal(self, sig: int) -> None:
        try:
            os.killpg(self._proc.pid, sig)
        except (ProcessLookupError, PermissionError):
            pass

    def warte(self, stop: threading.Event | None) -> Ergebnis:
        """Waits for the child and answers its result. A set `stop` event ends it (`abgebrochen`), so do the time limit (`zeitlimit`) and a hang:
        this long without growing CPU time (`haengt`)."""
        if self._proc is None:
            return Ergebnis("fehler", self._start_fehler or "start", 0.0, None)
        stand, seit, naechste = self.cpu_s() or 0.0, time.monotonic(), time.monotonic() + self._takt_s
        while True:
            try:
                self._proc.wait(0.1)
                break
            except subprocess.TimeoutExpired:
                pass
            jetzt = time.monotonic()
            if stop is not None and stop.is_set():
                self.beende("abgebrochen")
            elif jetzt - self._start > self._frist_s:
                self.beende("zeitlimit")
            elif jetzt >= naechste:
                naechste = jetzt + self._takt_s
                cpu = self.cpu_s()
                if cpu is not None and cpu - stand >= CPU_SCHRITT_S:
                    stand, seit = cpu, jetzt
                elif jetzt - seit > self._haengt_s:
                    self.beende("haengt")
            if self._beendet:
                break
        rc = self._proc.wait()
        self._signal(signal.SIGKILL)
        for t in self._leser:
            t.join(2.0)
        return self._ergebnis(rc)

    def _ergebnis(self, rc: int) -> Ergebnis:
        sek = round(time.monotonic() - self._start, 3)
        aus = "".join(self._schwanz["aus"])
        roh = "".join(self._schwanz["fehler"])
        sd_ergebnis = _ERGEBNIS.search(roh) if self.modus == "einheit" else None
        haupt = _HAUPT.search(roh) if self.modus == "einheit" else None
        fehler = "\n".join(z for z in roh.splitlines() if not (self.modus == "einheit" and _SD_ZEILE.match(z)))
        if self._beendet == "abgebrochen":
            return Ergebnis("abgebrochen", "abgebrochen", sek, rc, aus, fehler)
        if self._beendet:
            return Ergebnis("fehler", self._beendet, sek, rc, aus, fehler)
        if self.modus == "einheit":
            if sd_ergebnis is None:
                s = _START_FEHLER.search(roh)
                return Ergebnis("fehler", ("start: " + (s.group(0) if s else _grund_aus(fehler, rc)))[:GRUND_MAX], sek, rc, aus, fehler)
            res = sd_ergebnis.group(1)
            if res == "oom-kill":
                return Ergebnis("fehler", "speicher", sek, rc, aus, fehler)
            if res == "timeout":
                return Ergebnis("fehler", "zeitlimit", sek, rc, aus, fehler)
            if haupt and haupt.group(1) == "killed":
                if res == "success" and haupt.group(2) == "TERM":
                    return Ergebnis("abgebrochen", "abgebrochen", sek, rc, aus, fehler)
                return Ergebnis("fehler", f"signal {haupt.group(2)}", sek, rc, aus, fehler)
            if res == "success" and rc == 0:
                return Ergebnis("ok", "", sek, rc, aus, fehler)
            return Ergebnis("fehler", _grund_aus(fehler, rc) if fehler.strip() else f"{res}, rc {rc}", sek, rc, aus, fehler)
        if rc == 0:
            return Ergebnis("ok", "", sek, rc, aus, fehler)
        if rc < 0:
            return Ergebnis("fehler", f"signal {signal.Signals(-rc).name}", sek, rc, aus, fehler)
        if "MemoryError" in fehler or "Cannot allocate memory" in fehler or "std::bad_alloc" in fehler:
            return Ergebnis("fehler", "speicher", sek, rc, aus, fehler)
        return Ergebnis("fehler", _grund_aus(fehler, rc), sek, rc, aus, fehler)


def starte(befehl: list[str], speicher_mb: int, zeitlimit_s: int, cwd: str | None = None, *, instanz: str = "", laeufer: str | None = None,
           umgebung: dict[str, str] | None = None, modus: str | None = None, haengt_s: float = HAENGT_S, takt_s: float = TAKT_S,
           eigene_frist_s: float | None = None, nr: int | None = None) -> Kind:
    """Starts one child. With a user manager it is a transient service in the slice of `instanz` ("" the live studio, a letter a test instance)
    with `MemoryMax=<speicher_mb>M`, no swap, the lowest CPU weight and `RuntimeMaxSec=<zeitlimit_s>`; `laeufer` is the runner's unit name
    (BindsTo). Without one it is a plain child under `prlimit --as`. `modus` forces "einheit" or "einfach" (tests). `eigene_frist_s` is our own
    time limit (default `zeitlimit_s`); a start that fails is not raised: `warte` answers it as a failed result."""
    if modus is None:
        modus = "einheit" if benutzerverwaltung() else "einfach"
    if modus not in ("einheit", "einfach"):
        raise ValueError(f"unknown mode: {modus!r}")
    if nr is None:
        with _zaehler_sperre:
            nr = next(_zaehler)
    return Kind(befehl, speicher_mb, zeitlimit_s, cwd, instanz, laeufer, umgebung, modus, haengt_s, takt_s, eigene_frist_s, nr)
