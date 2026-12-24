#!/usr/bin/env python3
"""cypher-dj workshop: what preparing your own tracks needs, set up in your own folders.

Usage: cypher-dj workshop [--status]
A virtual environment with PyTorch for the CPU and the analysis packages, the beat model and the CPU stem model, all below the user's
workshop (~/.local/share/cypherdj/workshop, CYPHERDJ_WORKSHOP). No root, no GPU, no system PyTorch, nothing is written into the program.
Every step that is done is skipped on the next run, a broken download is repeated, the marker `ready` is written last.
`--hint` is what `cypher-dj start` asks: one line when the workshop is missing, else nothing.
CYPHERDJ_WORKSHOP_CACHE names a folder that keeps the downloaded wheels and models (the release check on the runner).
Exit: 0 ready, 1 not ready or a step failed, 2 usage or refused.
"""
from __future__ import annotations

import contextlib
import errno
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

HIER = Path(__file__).resolve().parent
DJK = HIER.parent
sys.path.insert(0, str(DJK / "workshop"))
sys.path.insert(0, str(DJK))              # run as `python3 -I`: neither folder is on the path by itself
from ablage import workshop as W          # noqa: E402
from werkstatt import weights as gewichte, weights_stems_cpu as gewichte_stems_cpu   # noqa: E402  (standard library only at the top)

TORCH_INDEX = "https://download.pytorch.org/whl/cpu"
PYTHON_VERSION = sys.version_info[:2]
PYTHONS = ((3, 11), (3, 14))              # the pins have wheels for these
TRIES = 3
BEAT, STEM = "beat_this-final0.ckpt", "htdemucs-955717e8.th"
MODELS = {BEAT: (gewichte, "beat model", 81), STEM: (gewichte_stems_cpu, "stem model for the CPU", 84)}
HOSTS = {"torch": "download.pytorch.org", "packages": "pypi.org", BEAT: "cloud.cp.jku.at", STEM: "dl.fbaipublicfiles.com"}
# what pip says when a server cannot be reached; its last line then reads as if the version did not exist
NO_NETWORK = re.compile(r"NewConnectionError|ConnectTimeoutError|ReadTimeoutError|Read timed out|name resolution|Name or service not known|"
                        r"Network is unreachable|Connection (refused|reset)|ProxyError|SSLError|ProtocolError")
NOT_THE_NETWORK = (errno.ENOSPC, errno.EDQUOT, errno.EACCES, errno.EPERM, errno.EROFS)
TORCH_REQ = ("anforderungen-cpu-torch.txt",)
PACKAGE_REQ = ("anforderungen-cpu.txt", "anforderungen-stems-cpu.txt")
CHECK = """import sys
import jsonschema, referencing, scipy.signal, soundfile, soxr, essentia.standard
from beat_this.inference import Audio2Beats
Audio2Beats(checkpoint_path=sys.argv[1], device="cpu")
from werkstatt import stems
stems.lade_modell_cpu(sys.argv[2])
"""


class Failed(Exception):
    """A step could not be done; the message is for the person at the terminal."""


def cause(line: str) -> str:
    """The words of a pip warning that name the cause, without the object dumps around them."""
    m = re.search(r"\[Errno [^\]]*\][^'\"()]*", line)
    return m.group(0) if m else line[-200:]


def unreachable(host: str, why: str) -> str:
    return f"The download from {host} failed. Check the internet connection (and a proxy, if you use one).\n{why.strip()[-240:]}"


def sizes() -> dict:
    return json.loads((HIER.parent / "config" / "workshop.json").read_text(encoding="utf-8"))


def model_there(path, name) -> bool:
    path = Path(path)
    return path.is_file() and gewichte.sha256(path) == MODELS[name][0].SHA256


def _run(argv, cwd=None, env=None):
    """One command, quietly: (exit code, what it wrote)."""
    r = subprocess.run([str(a) for a in argv], cwd=cwd, env=env, capture_output=True, text=True, errors="replace")
    return r.returncode, "\n".join((r.stdout + r.stderr).strip().splitlines()[-60:])


def _fetch(name, dest):
    """Download one model with the module that knows its address and checksum."""
    said = io.StringIO()
    with contextlib.redirect_stdout(said):
        rc = MODELS[name][0].main(["--ziel", str(dest)])
    if rc != 0:
        raise OSError(" ".join(said.getvalue().split())[-200:])


def _pins(names) -> str:
    """A key of what a pip step installs: the files, what they include, and the Python version."""
    h = hashlib.sha256(f"python{PYTHON_VERSION[0]}.{PYTHON_VERSION[1]}".encode())
    todo = [DJK / "workshop" / n for n in names]
    while todo:
        text = todo.pop(0).read_bytes()
        h.update(text)
        todo += [DJK / "workshop" / z.split()[1] for z in text.decode().splitlines() if z.startswith("-r ")]
    return h.hexdigest()


class Setup:
    def __init__(self, env, run, fetch, out):
        self.env, self.run, self.fetch, self.out = env, run, fetch, out
        self.folder = W.folder(env)
        self.venv = self.folder / "venv"
        self.python = self.venv / "bin" / "python"
        cache = env.get("CYPHERDJ_WORKSHOP_CACHE") or ""
        self.cache = Path(cache) if cache else None
        self.wheels = (self.cache or self.folder) / "wheels"
        try:
            self.state = json.loads((self.folder / "state.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.state = {}
        self.changed = False
        self.child_env = {k: v for k, v in env.items() if k not in ("PYTHONPATH", "PYTHONHOME")}

    # ---- what is done -----------------------------------------------------------------------------------------------------------

    def venv_ok(self) -> bool:
        return self.python.is_file() and self.state.get("python") == f"{PYTHON_VERSION[0]}.{PYTHON_VERSION[1]}"

    def pip_done(self, step, names) -> bool:
        return self.venv_ok() and self.state.get(step) == _pins(names)

    def model_path(self, name) -> Path:
        return Path(W.weights(name, DJK / "workshop" / "gewichte" / name, self.env))

    def model_done(self, name) -> bool:
        return model_there(self.model_path(name), name)

    def steps(self):
        v = f"{PYTHON_VERSION[0]}.{PYTHON_VERSION[1]}"
        return (
            (f"Python {v} environment", self.venv_ok, self.make_venv),
            ("PyTorch 2.10.0 for the CPU (about 190 MB)", lambda: self.pip_done("torch", TORCH_REQ),
             lambda: self.pip("torch", TORCH_REQ, TORCH_INDEX)),
            ("analysis and stem packages (about 90 MB)", lambda: self.pip_done("packages", PACKAGE_REQ),
             lambda: self.pip("packages", PACKAGE_REQ)),
            *((f"{what} ({mb} MB)", lambda n=name: self.model_done(n), lambda n=name: self.model(n))
              for name, (_, what, mb) in MODELS.items()),
            ("check that it loads", lambda: not self.changed and (self.folder / W.READY).is_file(), self.check),
        )

    # ---- the steps --------------------------------------------------------------------------------------------------------------

    def save(self):
        (self.folder / "state.json").write_text(json.dumps(self.state, indent=1) + "\n", encoding="utf-8")

    def command(self, argv, cwd=None):
        rc, said = self.run(argv, cwd=cwd, env=self.child_env)
        if rc != 0:
            raise Failed(said or f"exit code {rc}")   # the whole of it: `pip` looks for a lost network, `all` prints the end

    def make_venv(self):
        clear = ["--clear"] if self.venv.exists() else []
        self.state = {}
        self.command([sys.executable, "-m", "venv", *clear, self.venv])
        self.state["python"] = f"{PYTHON_VERSION[0]}.{PYTHON_VERSION[1]}"

    def pip(self, step, names, index=None):
        """Wheels into a folder (from the index when they are not there yet), then installed from that folder only."""
        self.wheels.mkdir(parents=True, exist_ok=True)
        base = [self.python, "-m", "pip"]
        common = ["--disable-pip-version-check", "--quiet", "--no-cache-dir", "--no-deps", "--find-links", self.wheels]
        files = [a for n in names for a in ("-r", DJK / "workshop" / n)]
        offline = [*base, "install", *common, "--no-index", *files]
        if self.run([str(a) for a in (*offline, "--dry-run")], env=self.child_env)[0] != 0:
            try:
                self.command([*base, "wheel", *common, "--retries", "5", "--timeout", "60", "--wheel-dir", self.wheels,
                              *(["--index-url", index] if index else []), *files])
            except Failed as e:
                lost = next((z for z in str(e).splitlines() if NO_NETWORK.search(z)), None)
                if lost is None:
                    raise
                raise Failed(unreachable(HOSTS[step], cause(lost))) from e
        self.command(offline)
        self.state[step] = _pins(names)

    def model(self, name):
        dest = self.folder / "weights" / name
        cached = self.cache / "weights" / name if self.cache else None
        if cached and model_there(cached, name):
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(cached, dest)
            return
        for attempt in range(1, TRIES + 1):
            try:
                self.fetch(name, dest)
                break
            except Exception as e:   # noqa: BLE001 (network errors come in many classes; each one is a reason to try again)
                if attempt == TRIES:
                    if isinstance(e, OSError) and e.errno in NOT_THE_NETWORK:
                        raise Failed(f"the model cannot be written: {e}") from e
                    raise Failed(unreachable(HOSTS[name], f"tried {TRIES} times: {e}")) from e
        if cached:
            cached.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(dest, cached)

    def check(self):
        self.command([self.python, "-c", CHECK, self.model_path(BEAT), self.model_path(STEM)], cwd=str(DJK / "workshop"))

    # ---- the run ----------------------------------------------------------------------------------------------------------------

    def status(self) -> int:
        ready = (self.folder / W.READY).is_file() and W.user_python(self.env) is not None
        for label, done, _ in self.steps():
            self.out(f"{'ok     ' if done() else 'missing'}  {label}")
        code = DJK / "workshop" / ".venv" / "bin" / "python"
        if code.is_file():
            self.out(f"A workshop next to the program code is used first: {code.parent.parent}")
        self.out(f"Workshop in {self.folder}: {'ready' if ready else 'not set up, run  cypher-dj workshop'}")
        return 0 if ready else 1

    def all(self) -> int:
        steps = self.steps()
        if all(done() for _, done, _ in steps):
            self.out(f"Workshop in {self.folder}: already set up.")
        else:
            s = sizes()
            self.out(f"Workshop in {self.folder}")
            self.out(f"This downloads about {s['download_mb']} MB (PyTorch from download.pytorch.org, Python packages from pypi.org, "
                     f"the beat model from cloud.cp.jku.at, the stem model from dl.fbaipublicfiles.com) and takes about {s['disk_gb']} GB of disk.")
        self.folder.mkdir(parents=True, exist_ok=True)
        for i, (label, done, do) in enumerate(steps, 1):
            head = f"[{i}/{len(steps)}] {label}"
            if done():
                self.out(f"{head}: already there")
                continue
            self.changed = True
            (self.folder / W.READY).unlink(missing_ok=True)
            t0 = time.monotonic()
            if sys.stdout.isatty():
                print(f"{head} ...", flush=True)
            try:
                do()
            except (Failed, OSError) as e:
                self.out(f"{head}: failed")
                self.out("\n".join(str(e).splitlines()[-12:]))
                self.out(f"Run  cypher-dj workshop  again: the finished steps are skipped. To start over, delete {self.folder}.")
                return 1
            self.save()
            self.out(f"{head}: done in {time.monotonic() - t0:.0f} s")
        (self.folder / W.READY).write_text(json.dumps({"python": self.state.get("python")}) + "\n", encoding="utf-8")
        if self.cache is None:
            shutil.rmtree(self.wheels, ignore_errors=True)
        lacking = [p for p in ("ffmpeg", "rubberband") if shutil.which(p, path=self.env.get("PATH")) is None]
        if lacking:
            self.out(f"Preparing also needs {' and '.join(lacking)}: sudo apt install ffmpeg rubberband-cli")
        self.out("Done. Start the studio (cypher-dj start), add your music folder in the library and press PREPARE on a track.")
        return 0


def main(argv=None, env=None, run=None, fetch=None, out=None, uid=None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    env = dict(os.environ) if env is None else env
    out = out or (lambda line: print(line, flush=True))
    if argv == ["--hint"]:
        if W.missing(env, DJK):
            out(f"Your own tracks: run  cypher-dj workshop  once (downloads about {sizes()['download_mb']} MB), then PREPARE works.")
        return 0
    if argv not in ([], ["--status"]):
        out("Usage: cypher-dj workshop [--status]")
        return 0 if argv in (["--help"], ["-h"]) else 2
    if (os.getuid() if uid is None else uid) == 0:
        out("cypher-dj: do not run as root; the workshop belongs to the user who prepares the tracks.")
        return 2
    setup = Setup(env, run or _run, fetch or _fetch, out)
    if argv == ["--status"]:
        return setup.status()
    if not PYTHONS[0] <= PYTHON_VERSION <= PYTHONS[1]:
        out(f"cypher-dj workshop needs Python {PYTHONS[0][0]}.{PYTHONS[0][1]} to {PYTHONS[1][0]}.{PYTHONS[1][1]}, "
            f"this is {PYTHON_VERSION[0]}.{PYTHON_VERSION[1]}.")
        return 1
    return setup.all()


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print("\ninterrupted; run  cypher-dj workshop  again to continue")
        sys.exit(1)
