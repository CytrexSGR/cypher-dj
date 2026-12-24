"""An own sound server for one test instance: PipeWire, its Pulse side and a session manager without any device, in its own runtime folder.

A silent instance on the sound server of the desktop shares its graph with a running studio: every start and stop adds and removes nodes there, and
the owner's output counts an error each time (2026-12-22, two starts, two errors while he listened). The caller puts the returned variables into the
environment of djk-start and djk-stop; start/placement.sh hands them to every unit of an instance letter, never to the production studio.
"""
import os
import shutil
import subprocess
import time
from pathlib import Path

PARTS = (("pipewire", ["pipewire"], "pipewire-0"), ("pulse", ["pipewire-pulse"], "pulse/native"), ("session", ["wireplumber", "-p", "policy"], None))
WAIT_S = 5.0
SETTLE_S = 0.5   # the session manager has no socket to wait for


def folder(letter):
    return Path(os.environ.get("XDG_RUNTIME_DIR") or f"/run/user/{os.getuid()}") / f"djk-private-sound-{letter}"


def unit(letter, part):
    return f"djk-private-sound-{letter}-{part}"   # not cypherdj-*-<letter>: those names count as units of the instance itself


def start(letter, run=subprocess.run, which=shutil.which, wait_s=WAIT_S, slot=""):
    """The variables that lead a client to the private server, or {} when a program is missing (then the instance uses the shared one).
    `slot` is the token of the holder (tools/tour/slots.py): the units carry it."""
    if any(which(cmd[0]) is None for _, cmd, _ in PARTS):
        return {}
    stop(letter, run)
    d = folder(letter)
    (d / "state").mkdir(parents=True, mode=0o700)
    d.chmod(0o700)
    env = {"PIPEWIRE_RUNTIME_DIR": str(d), "PULSE_SERVER": f"unix:{d}/pulse/native"}
    own = {**env, "PULSE_RUNTIME_PATH": f"{d}/pulse", "XDG_STATE_HOME": f"{d}/state"}
    if slot:
        own["CYPHERDJ_SLOT"] = slot
    for part, cmd, socket in PARTS:
        r = run(["systemd-run", "--user", "--quiet", "--collect", f"--unit={unit(letter, part)}", *(f"--setenv={k}={v}" for k, v in own.items()), which(cmd[0]), *cmd[1:]],
                capture_output=True, text=True)
        end = time.monotonic() + wait_s
        while r.returncode == 0 and socket and not (d / socket).exists() and time.monotonic() < end:
            time.sleep(0.05)
        if r.returncode != 0 or (socket and not (d / socket).exists()):
            stop(letter, run)
            raise RuntimeError(f"private sound server: {part} did not start: {(r.stderr or 'no socket').strip()[-200:]}")
    time.sleep(SETTLE_S if wait_s else 0)
    return env


def stop(letter, run=subprocess.run):
    run(["systemctl", "--user", "stop", *(f"{unit(letter, p)}.service" for p, _, _ in reversed(PARTS))], capture_output=True, text=True)
    shutil.rmtree(folder(letter), ignore_errors=True)
