#!/usr/bin/env python3
"""Standing graph against the core watchdogs, on a private sound server (ADR 016 addendum 2026-12-24).

A silent test instance (a letter from tools/tour/slots.py) with its own PipeWire: two null sinks, "drv" (highest driver
priority: it drives the graph) and "out". The core plays its master to drv and its test signal (--pruef-cue) to out, the
fallback path sits alongside, both as transient units with the [Service] settings of djk/units (watchdog included). The recorder
takes the monitor of out: what a listener on the surviving output hears.

Per case one recording and one event. Counted: restarts of the core (NRestarts), the watchdog lines of its journal, at the sink
the runs of zeros in the recording and the time in which the graph gave the recorder no cycle at all, and how long the fallback
path looped instead of the core (its journal).
Cases: quiet (control), remove_sink (the sink that drives is unloaded and loaded again), default_sink, suspend, stall_150,
stall_1500, stall_3000 (the sound server itself is stopped with SIGSTOP), stall_edge (three times: a master edge of the core is
cut and the server stopped at once, so the core's connector heals into a standing server), core_stop (SIGSTOP on the core),
core_loop (endless loop in the callback through --test-last-*; its own core start), loop_systemd (the same with the self-watchdog
off: the second line, WatchdogSec, must kill), server_restart (the sound server is restarted
under the running core; no recording, the event time is until a new core is active; it takes the sinks with it, so it runs last).

Usage, under systemd-run with nice 19 (it never touches the desktop's sound server: it aborts without a private one):
  standstill.py --out <folder> [--core <binary>] [--cases a,b,...]
"""
import argparse
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
DJK = HERE.parents[2]
sys.path.insert(0, str(DJK / "tools"))
sys.path.insert(0, str(HERE))
from tour import private_sound, slots  # noqa: E402
import unit_properties as unit_eigenschaften  # noqa: E402

CASES = ["quiet", "remove_sink", "default_sink", "suspend", "stall_150", "stall_1500", "stall_3000", "stall_edge", "core_stop",
         "core_loop", "loop_systemd", "server_restart"]
RATE = 48000
LOOP_AFTER_CYCLES = 1500  # core_loop: the endless loop starts in this cycle (8 s at 256 frames)


def run(args, env=None, check=True, timeout=60):
    r = subprocess.run(args, env=env, capture_output=True, text=True, timeout=timeout)
    if check and r.returncode != 0:
        raise RuntimeError(f"{' '.join(map(str, args))}: rc {r.returncode}: {r.stderr.strip()[-300:]}")
    return r.stdout


class Bench:
    def __init__(self, letter, token, sound, out, core, notbahn, recorder):
        self.letter, self.token, self.out = letter, token, out
        self.core, self.notbahn, self.recorder = core, notbahn, recorder
        self.env = dict(os.environ, **sound, CYPHERDJ_INSTANZ=letter)
        self.unit_env = dict(sound, CYPHERDJ_INSTANZ=letter, CYPHERDJ_SLOT=token,
                             CYPHERDJ_KIT_ORDNER=f"/dev/shm/cypherdj-{letter}/kits", CYPHERDJ_BK_ORDNER=f"/dev/shm/cypherdj-{letter}/bk")
        self.core_unit, self.nb_unit = f"cypherdj-kern-{letter}", f"cypherdj-notbahn-{letter}"
        self.drv, self.out_sink = f"cypherdj-pruef-{letter}-drv", f"cypherdj-pruef-{letter}-out"
        self.modules = {}
        server = self.pactl("info")
        if f"djk-private-sound-{letter}" not in server:
            raise RuntimeError(f"pactl does not talk to the private server of instance {letter}: nothing is started")

    def pactl(self, *args):
        return run(["pactl", *args], env=self.env)

    def load_sink(self, name, priority):
        self.modules[name] = self.pactl("load-module", "module-null-sink", f"sink_name={name}", "channels=4",
                                        "channel_map=front-left,front-right,rear-left,rear-right",
                                        f"sink_properties=node.description={name} priority.driver={priority}").strip()
        for _ in range(100):
            if f"{name}:playback_RL" in run(["pw-link", "-i"], env=self.env):
                return
            time.sleep(0.05)
        raise RuntimeError(f"sink {name} has no ports")

    def unload_sink(self, name):
        self.pactl("unload-module", self.modules.pop(name))

    def start_unit(self, unit, unit_file, command):
        run(["systemctl", "--user", "reset-failed", unit], check=False)
        # everything as in the unit, except the priority: a test run computes at nice 19
        settings = [s for s in unit_eigenschaften.eigenschaften(DJK / "units" / unit_file) if not s.startswith("Nice=")]
        args = ["systemd-run", "--user", "--quiet", "--collect", f"--unit={unit}", "-p", "Nice=19", "-p", "RuntimeMaxSec=600"]
        for s in settings:
            args += ["-p", s]
        args += [f"--setenv={k}={v}" for k, v in self.unit_env.items()]
        run(args + ["--", "/usr/bin/pw-jack", "-p", "256", *command])

    def start(self, extra=()):
        config = self.out / "kern.toml"
        text = (DJK / "config" / "kern.toml").read_text()
        lines = [("pruefmodus = true" if z.startswith("pruefmodus =") else z) for z in text.splitlines()]
        config.write_text("\n".join(lines) + "\n")
        for f in ("bus", "zustand"):
            Path(f"/dev/shm/cypherdj-{self.letter}/{f}").unlink(missing_ok=True)
        self.start_unit(self.nb_unit, "cypherdj-notbahn.service",
                        [self.notbahn, "--master", f"{self.drv}:playback_F", "--cue", f"{self.out_sink}:playback_F", "--daneben",
                         "--vor", f"{self.core_unit}:notbahn_vor"])
        self.start_unit(self.core_unit, "cypherdj-kern.service",
                        [self.core, "--konfig", config, "--pruefmodus", "--pruef-cue", "--master", f"{self.drv}:playback_F",
                         "--cue", f"{self.out_sink}:playback_F", "--waechter-ms", "100", *extra])

    def stop(self):
        for unit in (self.core_unit, self.nb_unit):
            run(["systemctl", "--user", "stop", unit], check=False)
            run(["systemctl", "--user", "reset-failed", unit], check=False)

    def show(self, unit):
        out = run(["systemctl", "--user", "show", "-p", "NRestarts", "-p", "MainPID", "-p", "ActiveState", unit])
        return dict(z.split("=", 1) for z in out.splitlines() if "=" in z)

    def restarts(self):
        return int(self.show(self.core_unit).get("NRestarts") or 0)

    def wait_active(self, seconds=20):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            if self.show(self.core_unit).get("ActiveState") == "active":
                return
            time.sleep(0.2)
        raise RuntimeError("the core unit did not become active")

    def journal(self, since):
        """(seconds, message) of the watchdog lines and the fallback path's state lines since `since`."""
        out = run(["journalctl", "--user", "-u", self.core_unit, "-u", self.nb_unit, "--since", f"@{since}",
                   "-o", "short-monotonic", "--no-pager"], check=False)
        keys = ("Selbst-Waechter", "Watchdog", "zustand ", "Main process exited", "audio server closed", "Kante")
        found = []
        for z in out.splitlines():
            m = re.match(r"\[\s*([\d.]+)\] .*?\]: (.*)", z)
            if m and any(k in m[2] for k in keys):
                found.append((float(m[1]), m[2]))
        return found

    def record(self, name):
        path = self.out / f"{name}.f32"
        ready = self.out / f"{name}.ready"
        ready.unlink(missing_ok=True)
        p = subprocess.Popen(["pw-jack", "-p", "256", self.recorder, "--quelle", self.out_sink, "--datei", path,
                              "--sekunden", "60", "--bereit", ready], env=self.env, stderr=subprocess.DEVNULL)
        for _ in range(200):
            if ready.exists() and ready.stat().st_size:
                return p, path
            time.sleep(0.05)
        p.kill()
        raise RuntimeError("the recorder does not record")

    # ---- the events; each returns how long it lasted in ms (measured), or None
    def quiet(self):
        time.sleep(4)

    def remove_sink(self):
        self.unload_sink(self.drv)
        time.sleep(3)
        self.load_sink(self.drv, 3000)
        time.sleep(1)

    def default_sink(self):
        self.pactl("set-default-sink", self.out_sink)
        time.sleep(2)
        self.pactl("set-default-sink", self.drv)
        time.sleep(1)

    def suspend(self):
        self.pactl("suspend-sink", self.drv, "1")
        time.sleep(2)
        self.pactl("suspend-sink", self.drv, "0")
        time.sleep(1)

    def server_pid(self):
        pid = int(run(["systemctl", "--user", "show", "-p", "MainPID", "--value",
                       f"{private_sound.unit(self.letter, 'pipewire')}.service"]).strip())
        if pid <= 0:
            raise RuntimeError("no private sound server process")
        return pid

    def stall(self, ms, before=None):
        pid = self.server_pid()
        if before:
            before()
        t0 = time.monotonic()
        os.kill(pid, signal.SIGSTOP)
        try:
            time.sleep(ms / 1000)
        finally:
            os.kill(pid, signal.SIGCONT)
        lasted = (time.monotonic() - t0) * 1000
        time.sleep(4)
        return lasted

    def stall_150(self):
        return self.stall(150)

    def stall_1500(self):
        return self.stall(1500)

    def stall_3000(self):
        return self.stall(3000)

    def stall_edge(self):  # the connector finds the edge gone and calls jack_connect, which does not return while the server stands
        def cut():
            run(["pw-link", "-d", f"{self.core_unit}:master_L", f"{self.drv}:playback_FL"], env=self.env)
        total = 0.0
        for _ in range(3):
            total += self.stall(1500, before=cut)
            self.wait_active()
        return total

    def core_stop(self):
        pid = int(self.show(self.core_unit)["MainPID"])
        if pid <= 0:
            raise RuntimeError("no core process")
        os.kill(pid, signal.SIGSTOP)
        time.sleep(4)

    def core_loop(self):  # the loop was armed at the start of the core: wait for the restart, stop before the next one
        end = time.monotonic() + 40
        while time.monotonic() < end and self.restarts() == 0:
            time.sleep(0.1)
        time.sleep(3)

    def loop_systemd(self):
        self.core_loop()

    def server_restart(self):
        time.sleep(1.5)
        since, before, old = f"{time.time():.3f}", self.restarts(), self.show(self.core_unit)["MainPID"]
        t0 = time.monotonic()
        run(["systemctl", "--user", "restart", f"{private_sound.unit(self.letter, 'pipewire')}.service"])
        while True:
            s = self.show(self.core_unit)
            if s.get("ActiveState") == "active" and s.get("MainPID") not in (old, "0"):
                break
            if time.monotonic() - t0 > 20:
                raise RuntimeError("no new core within 20 s of the server restart")
            time.sleep(0.02)
        lasted = (time.monotonic() - t0) * 1000
        time.sleep(1)
        return {"case": "server_restart", "restarts": self.restarts() - before, "event_ms": round(lasted, 1),
                "journal": [z for _, z in self.journal(since) if not z.startswith("zustand ")]}

    def case(self, name):
        if name == "server_restart":
            return self.server_restart()
        if name in ("core_loop", "loop_systemd"):
            self.stop()
            since = f"{time.time():.3f}"
            off = ["--waechter-ms", "0"] if name == "loop_systemd" else []
            self.start(["--test-last-alle", str(LOOP_AFTER_CYCLES), "--test-last-perioden", "10000000", *off])
            self.wait_active()
            before = 0
        else:
            time.sleep(1.5)  # past the grace of the last graph change
            since = f"{time.time():.3f}"
            before = self.restarts()
        recorder, path = self.record(name)
        try:
            time.sleep(1.5)
            lasted = getattr(self, name)()
        finally:
            recorder.send_signal(signal.SIGTERM)
            recorder.wait(timeout=30)
        restarts = self.restarts() - before
        meta = json.loads(Path(f"{path}.json").read_text())
        cue = np.fromfile(path, dtype=np.float32)[: meta["frames"] * 4].reshape(-1, 4)[:, 0]
        quiet = np.concatenate(([0], (np.abs(cue) < 1e-3).astype(np.int8), [0]))
        d = np.diff(quiet)
        runs = [int(e - a) for a, e in zip(np.flatnonzero(d == 1), np.flatnonzero(d == -1)) if e - a >= 48]
        journal = self.journal(since)
        # "zustand 1" (loop) ... "zustand 3" (hand back), by journal time: how long the fallback path's loop was heard instead of
        # the core. By time, not by its w: a null sink catches up after a stall, and the loop counts those cycles too.
        loop, start = 0.0, None
        for t, line in journal:
            if line.startswith("zustand 1 "):
                start = t
            elif line.startswith("zustand 3 ") and start is not None:
                loop, start = loop + t - start, None
        result = {"case": name, "restarts": restarts, "event_ms": None if lasted is None else round(lasted, 1),
                  "zeros_ms": round(sum(runs) * 1000 / RATE, 1), "zero_runs": len(runs),
                  "no_cycle_ms": round(meta["no_cycle_ns"] / 1e6, 1), "longest_gap_ms": round(meta["longest_gap_ns"] / 1e6, 1),
                  "fallback_loop_ms": round(loop * 1000, 1), "recorded_s": round(meta["frames"] / RATE, 2),
                  "journal": [z for _, z in journal if not z.startswith("zustand ")]}
        for f in (path, Path(f"{path}.json"), self.out / f"{name}.ready"):
            f.unlink(missing_ok=True)
        if name in ("core_loop", "loop_systemd"):  # the next case gets a core without the loop in it
            self.stop()
            self.start()
        if name in ("core_stop", "core_loop", "loop_systemd") or restarts:
            self.wait_active()
            time.sleep(2)
        return result


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--core", default=DJK / "core" / "build-own" / "cypherdj-kern", type=Path)
    ap.add_argument("--notbahn", default=DJK / "fallback" / "build" / "cypherdj-notbahn", type=Path)
    ap.add_argument("--recorder", default=DJK / "core" / "build-own" / "cypherdj-aufnehmer4", type=Path)
    ap.add_argument("--cases", default=",".join(CASES))
    a = ap.parse_args()
    cases = a.cases.split(",")
    unknown = [c for c in cases if c not in CASES]
    if unknown:
        ap.error(f"unknown case {unknown}")
    for p in (a.core, a.notbahn, a.recorder):
        if not p.resolve().is_file():
            ap.error(f"{p} is not built")
    a.out.mkdir(parents=True, exist_ok=True)

    slot = slots.take("core watchdog standstill")
    results = {"core": str(a.core.resolve()), "letter": slot.letter, "cases": []}
    bench = None
    try:
        sound = private_sound.start(slot.letter, slot=slot.token)
        if not sound:
            raise RuntimeError("no private sound server on this machine: never the desktop's one")
        bench = Bench(slot.letter, slot.token, sound, a.out.resolve(), a.core.resolve(), a.notbahn.resolve(), a.recorder.resolve())
        bench.load_sink(bench.drv, 3000)
        bench.load_sink(bench.out_sink, 1000)
        bench.start()
        bench.wait_active()
        time.sleep(3)
        results["graph"] = run(["pw-top", "-b", "-n", "2"], env=bench.env, check=False)[-2500:]
        for name in cases:
            try:
                r = bench.case(name)
            except (RuntimeError, OSError, subprocess.TimeoutExpired) as e:
                r = {"case": name, "error": str(e)}
            results["cases"].append(r)
            print(json.dumps(r), flush=True)
    finally:
        if bench:
            bench.stop()
        private_sound.stop(slot.letter)
        slot.release()
        (a.out / "standstill.json").write_text(json.dumps(results, indent=1))
    shutil.rmtree(a.out / "__pycache__", ignore_errors=True)
    return 0 if all("error" not in r for r in results["cases"]) else 1


if __name__ == "__main__":
    sys.exit(main())
