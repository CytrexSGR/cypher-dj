#!/usr/bin/env python3
"""The test instance letters as slots: one holder per letter, waiters are served in the order they came.

    slots.py run --who NAME [--wait MINUTES] -- COMMAND...    COMMAND gets its letter in CYPHERDJ_TEST_INSTANZ; exit 75: no slot (or no systemd)
    slots.py status                                           one line per place
    slots.py clean                                            stops what dead holders left, empties the free places
    with slots.take("who") as letter: ...                     the same from Python; take("who", "c") asks for one letter and never waits

Holding is a flock on $XDG_RUNTIME_DIR/cypherdj-slots/<letter>, which says who, pid, since, working folder and the token of the hold. The command
of `run` inherits the lock: killing the wrapper does not free the letter while the command lives. A dead holder frees it; what it wrote stays in
the file, so the next taker knows what to stop: the units of the letter, if a running one carries that token (CYPHERDJ_SLOT, handed to every unit
by start/placement.sh). An instance without it was started by somebody else and is left alone, and a unit without a letter is the studio.
Taken as well: a letter with running units, with the lock of a living page test (/dev/shm/cypherdj-testinstanz-<letter>.sperre; a hold writes that
lock itself, so a later page test is refused), with its page or core port bound, with a link or a freshly written stranger in place of its folder.
/dev/shm/cypherdj-<letter> of a hold carries the file .slot-runner and is removed with it. A folder without it is somebody else's: a named take
refuses it, a take of the next free letter and `clean` move it to ~/.cache/cypherdj-slots/aside/, never delete it.
A waiter also waits while less than 4 GB of memory is available. `run` must be the parent of what it starts: put systemd-run around slots.py.
"""
import argparse
import contextlib
import fcntl
import json
import os
import re
import shutil
import signal
import socket
import stat
import subprocess
import sys
import time
import uuid
from pathlib import Path

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))
sys.path.append(os.path.join(HERE, "..", "..", "contract"))
import ports  # noqa: E402
from tour import private_sound  # noqa: E402

# Handed out in this order. a is the manual acceptance checks', g, h and i are the page tests' outside a sealed box (h is their default): none
# of them is handed out, asking for one by name works.
LETTERS = "bcdef"
SHM = Path("/dev/shm")
ASIDE = Path.home() / ".cache" / "cypherdj-slots" / "aside"
MARK = ".slot-runner"
MIN_FREE_GB = 4
WAIT_MIN = 30
POLL_S = 1.0
QUIET_S = 60            # a stranger's folder written within this time has a living writer
RUNNING = ("active", "activating", "reloading", "deactivating")


class Busy(RuntimeError):
    """The letter is taken, no letter came free in time, or the machine cannot tell."""


# ---------------------------------------------------------------- the machine (replaced in tests)

def _systemctl(*args):
    try:
        r = subprocess.run(["systemctl", "--user", *args], capture_output=True, text=True)
    except OSError as e:
        raise Busy(f"systemctl cannot be run, no letter can be judged: {e}") from None
    if r.returncode != 0 and args[0] == "list-units":      # without the list nothing is known: never call a place free then
        raise Busy(f"systemctl cannot list the user units, no letter can be judged: {r.stderr.strip()[-200:]}")
    return r.stdout


def _free_gb():
    with open("/proc/meminfo") as f:
        kib = next(int(z.split()[1]) for z in f if z.startswith("MemAvailable:"))
    return kib / 1024 / 1024


def _port_bound(letter):
    for service, kind in (("seite", socket.SOCK_STREAM), ("kern", socket.SOCK_DGRAM)):
        port = ports.port(service, ports.instanz_k(letter))
        with socket.socket(socket.AF_INET, kind) as s:
            if kind == socket.SOCK_STREAM:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind(("127.0.0.1", port))
            except OSError:
                return port
    return None


# ---------------------------------------------------------------- processes and files

def runtime():
    return Path(os.environ.get("XDG_RUNTIME_DIR") or f"/run/user/{os.getuid()}") / "cypherdj-slots"


def lockfile(letter):
    runtime().mkdir(parents=True, exist_ok=True)
    return runtime() / letter


def _stat_fields(pid):
    """/proc/<pid>/stat behind the name (which may hold blanks): [state, ppid, ...], start time at 19; None without the process."""
    try:
        s = Path(f"/proc/{pid}/stat").read_text()
    except OSError:
        return None
    return s[s.rindex(")") + 2:].split()


def _ancestors():
    out, pid = set(), os.getpid()
    while pid > 1 and (f := _stat_fields(pid)):
        pid = int(f[1])
        out.add(pid)
    return out


def _page_lock(letter):
    return SHM / f"cypherdj-testinstanz-{letter}.sperre"


def _page_record(path):
    record = json.loads(path.read_text())
    return record if isinstance(record, dict) else {}


def _page_lock_lives(path):
    """The lock of djk/ui/lock.ts, {pid, start}, judged as there: it lives when that process has that start time. One difference: a file that
    cannot be read counts as taken here."""
    try:
        record = _page_record(path)
    except FileNotFoundError:
        return False
    except (OSError, ValueError):
        return True
    pid, start = record.get("pid"), record.get("start")
    if type(pid) is not int or pid <= 1 or not isinstance(start, str):
        return False
    f = _stat_fields(pid)
    return f is not None and start == f[19]


def _page_slot(path):
    """The token of the hold that wrote this page lock, or None."""
    with contextlib.suppress(OSError, ValueError):
        return _page_record(path).get("slot")
    return None


def _write_page_lock(letter, pid, token):
    """Writes the page lock for a hold, in the form lock.ts reads; False when a living stranger has it. `slot` tells a page test under the
    hold (ui/tests/support/instance.mjs) that the lock is its own."""
    path = _page_lock(letter)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.neu")
    f = _stat_fields(pid)
    tmp.write_text(json.dumps({"pid": pid, "start": f[19] if f else "", "slot": token}))
    try:
        try:
            os.link(tmp, path)              # fails when a lock is there: never over one that was written a moment ago
        except FileExistsError:
            if _page_slot(path) != token and _page_lock_lives(path):
                return False
            os.replace(tmp, path)
        return True
    finally:
        tmp.unlink(missing_ok=True)


def _drop_page_lock(letter, token):
    if token and _page_slot(_page_lock(letter)) == token:
        _page_lock(letter).unlink(missing_ok=True)


def remove_tree(path):
    """rmtree for a folder of a test instance: its content store writes into read-only folders (dr-xr-xr-x), which a plain rmtree cannot
    empty. Only `path` and folders below it are made writable; a link is neither followed nor removed."""
    def writable(p):
        if not os.path.islink(p):                                      # a link may point out of the folder: never follow it
            with contextlib.suppress(OSError):
                os.chmod(p, 0o700)

    if os.path.islink(path):
        return
    writable(path)
    for root, folders, _ in os.walk(path):
        for d in folders:
            writable(os.path.join(root, d))
    shutil.rmtree(path, ignore_errors=True)


def _special(folder, names):
    """Sockets and pipes hold no content and cannot be copied."""
    def plain(n):
        m = os.lstat(os.path.join(folder, n)).st_mode
        return stat.S_ISREG(m) or stat.S_ISDIR(m) or stat.S_ISLNK(m)
    return [n for n in names if not plain(n)]


# ---------------------------------------------------------------- one place

def _folder(letter):
    return SHM / f"cypherdj-{letter}"


def _units(letter):
    """(name, state) of the units of this letter. The names are filtered here as well: what does not end in -<letter> is never touched."""
    out = _systemctl("list-units", "--all", "--plain", "--no-legend", "--type=service",
                     f"cypherdj-*-{letter}.service", f"djk-private-sound-{letter}-*.service")
    name = re.compile(rf"(cypherdj-.+-{letter}|djk-private-sound-{letter}-[a-z]+)\.service")
    return [(z[0], z[2]) for z in (line.split() for line in out.splitlines()) if len(z) > 2 and name.fullmatch(z[0])]


def _running(letter):
    return [n for n, s in _units(letter) if s in RUNNING]


def _carries(names, token):
    """True when one of these units was started under the hold `token`."""
    return bool(token) and any(f"CYPHERDJ_SLOT={token}" in _systemctl("show", "-p", "Environment", "--value", n).split() for n in names)


def _reap(letter, token):
    """Stops what the hold `token` started. Some helpers do not carry it, so one running unit with it makes the whole letter the hold's.
    Running units of which none carries it are somebody else's instance: they stay, and its folder is not the hold's any more."""
    units = _units(letter)
    running = [n for n, s in units if s in RUNNING]
    if running and not _carries(running, token):
        with contextlib.suppress(OSError):
            (_folder(letter) / MARK).unlink()
        return
    own = [n for n, _ in units if n.startswith("cypherdj-")]
    if own:
        _systemctl("stop", *own)
        _systemctl("reset-failed", *own)
    if any(n.startswith("djk-private-sound-") for n in running):
        private_sound.stop(letter)


def _stock(letter):
    """What a folder without the mark holds: it is somebody else's."""
    d = _folder(letter)
    if d.is_symlink() or not d.is_dir() or (d / MARK).is_file():
        return []
    return sorted(os.listdir(d))


def _written_ago(folder):
    newest = 0.0
    for root, folders, files in os.walk(folder):
        for p in (root, *(os.path.join(root, n) for n in folders + files)):
            with contextlib.suppress(OSError):
                newest = max(newest, os.lstat(p).st_mtime)
    return max(time.time() - newest, 0.0)


def _in_use(letter):
    """Why this place cannot be handed out although nobody holds it, or None. The answer stays the same while the reason does."""
    d = _folder(letter)
    if d.is_symlink():
        return f"{d} is a link: left as it is"
    running = _running(letter)
    if running:
        return f"running units without a holder: {', '.join(running[:3])}{', ...' if len(running) > 3 else ''}"
    if _page_lock_lives(_page_lock(letter)):
        return f"page test lock {_page_lock(letter)}"
    port = _port_bound(letter)
    if port:
        return f"port {port} is in use"
    if _stock(letter) and _written_ago(d) < QUIET_S:
        return f"{d} of somebody else was written in the last {QUIET_S} s"
    return None


def _empty(letter):
    """Empties /dev/shm/cypherdj-<letter>; says what happened to content."""
    d = _folder(letter)
    if d.is_symlink() or not os.path.lexists(d):
        return None
    if (d / MARK).is_file():
        remove_tree(d)
        return "removed the leftovers of a hold"
    if d.is_dir() and not any(d.iterdir()):
        d.rmdir()
        return None
    ASIDE.mkdir(parents=True, exist_ok=True)
    name = f"{time.strftime('%Y%m%d-%H%M%S')}-cypherdj-{letter}"
    to, n = ASIDE / name, 1
    while os.path.lexists(to):
        n += 1
        to = ASIDE / f"{n}-{name}"
    gone = SHM / f".cypherdj-{letter}.{time.time_ns()}"
    os.rename(d, gone)                  # the name is free from here on: nothing is copied a second time
    try:
        shutil.copytree(gone, to, symlinks=True, ignore=_special)
    except BaseException:
        remove_tree(to)                 # half a copy: the folder itself stays the only one
        os.rename(gone, d)
        raise
    remove_tree(gone)
    return f"moved to {to}"


def mark(letter, record=None):
    """(Re)creates the folder of a held letter with its mark, so that others who only look at the folder see it as used."""
    _folder(letter).mkdir(exist_ok=True)
    (_folder(letter) / MARK).write_text(json.dumps(record or _record(letter)))


def _record(letter):
    try:
        return json.loads((runtime() / letter).read_text())
    except (OSError, ValueError):
        return None


def _holder(record):
    if not record:
        return "held"
    return f"held by {record.get('who')} (pid {record.get('pid')}, since {record.get('since')}, {record.get('cwd')})"


def _lock(letter):
    """The open lock file with the lock, or None. A few tries: `status` holds a shared lock for an instant."""
    f = open(lockfile(letter), "a+")
    for _ in range(3):
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return f
        except BlockingIOError:
            time.sleep(0.02)
    f.close()
    return None


def _try(letter, who, run, named):
    """(Slot, None) when the letter is now ours, else (None, why). `named`: asked for by letter, then a stranger's folder is left alone."""
    f = _lock(letter)
    if f is None:
        return None, _holder(_record(letter))
    token, slot, why = uuid.uuid4().hex, None, None
    try:
        if os.fstat(f.fileno()).st_size:        # a release empties the file: content means the holder died
            _reap(letter, (_record(letter) or {}).get("token"))
            f.truncate(0)
        why = _in_use(letter)
        if why is None and named and (stock := _stock(letter)):
            why = (f"{_folder(letter)} holds {len(stock)} entries ({', '.join(stock[:5])}) that this hold did not create: left as it is "
                   "(`slots.py clean` moves them aside)")
        if why is None and not _write_page_lock(letter, os.getpid(), token):
            why = f"page test lock {_page_lock(letter)}"
        if why is None:
            note = _empty(letter)
            record = {"who": who, "pid": os.getpid(), "since": time.strftime("%Y-%m-%d %H:%M:%S"), "cwd": os.getcwd(), "run": run,
                      "token": token}
            _folder(letter).mkdir()             # fails if it could not be emptied: then nothing is held
            mark(letter, record)
            f.write(json.dumps(record))
            f.flush()
            slot = Slot(letter, f, token, note)
    except (OSError, shutil.Error) as e:
        why = f"cannot be emptied: {e}"
    finally:
        if slot is None:
            _drop_page_lock(letter, token)
            f.close()
    return slot, why


def _from_parent(letter):
    """(letter, token) of the `slots.py run` above this process: what it starts uses that one and never takes a second."""
    above = _ancestors()
    for x in letter or ports.BUCHSTABEN:
        r = _record(x)
        if r and r.get("run") and r.get("pid") in above:
            f = _lock(x)
            if f is None:
                return x, r.get("token")
            f.close()
    return None


# ---------------------------------------------------------------- taking

class Slot:
    def __init__(self, letter, lock, token, note=None):
        self.letter, self._file, self.token, self.note = letter, lock, token, note      # note: what became of an earlier folder
        self.borrowed = lock is None            # the letter of a parent `run`: it releases, not we

    def release(self, clean=True):
        """Leaves the place empty. `clean=False`: nothing was started under this hold, so units and content are not ours to touch."""
        if self._file is None:
            return
        try:
            if clean:
                _reap(self.letter, self.token)
                running = _running(self.letter)
                if _carries(running, self.token):
                    return                      # the record stays: the next taker stops them again
                if not running:
                    _empty(self.letter)
            else:
                with contextlib.suppress(OSError):
                    (_folder(self.letter) / MARK).unlink()
                    _folder(self.letter).rmdir()
            self._file.truncate(0)
        except (OSError, RuntimeError, shutil.Error) as e:
            print(f"slots: instance {self.letter} is not emptied, the next taker does it: {e}", file=sys.stderr)
        finally:
            _drop_page_lock(self.letter, self.token)
            with contextlib.suppress(OSError):
                fcntl.flock(self._file, fcntl.LOCK_UN)     # also for what a command of `run` left behind with the inherited lock
            self._file.close()
            self._file = None

    def __enter__(self):
        return self.letter

    def __exit__(self, *a):
        self.release()


@contextlib.contextmanager
def _ticket():
    """A place in the queue, locked as long as its waiter lives; yields a function that says whether nobody came earlier."""
    queue = runtime() / "queue"
    queue.mkdir(parents=True, exist_ok=True)
    name = f"{time.monotonic_ns():020d}-{os.getpid()}"
    f = open(queue / f".{name}", "w")
    fcntl.flock(f, fcntl.LOCK_EX)
    os.rename(queue / f".{name}", queue / name)        # visible only once it is locked

    def first():
        for other in sorted(queue.glob("[0-9]*")):
            if other.name == name:
                break
            try:
                with open(other) as o:
                    fcntl.flock(o, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    other.unlink(missing_ok=True)      # its waiter is gone
            except FileNotFoundError:
                continue
            except BlockingIOError:
                return False
        return True

    try:
        yield first
    finally:
        (queue / name).unlink(missing_ok=True)
        f.close()


def _say(text):
    print(f"slots: {text}", file=sys.stderr, flush=True)


def take(who, letter=None, wait_s=WAIT_MIN * 60, run=False, say=_say):
    """A Slot. With `letter`: that one or Busy naming the holder, at once. Without: the next free one, after those who came before."""
    if letter is not None and (len(letter) != 1 or letter not in ports.BUCHSTABEN):
        raise ValueError(f"instance letters are {ports.BUCHSTABEN[0]} to {ports.BUCHSTABEN[-1]}, got {letter!r}")
    above = _from_parent(letter)
    if above:
        return Slot(above[0], None, above[1])
    if letter is not None:
        slot, why = _try(letter, who, run, named=True)
        if slot is None:
            raise Busy(f"instance {letter} is taken: {why}")
        return slot
    end, said = time.monotonic() + wait_s, None
    with _ticket() as first:
        while True:
            free = _free_gb()
            if not first():
                key = text = "others came first"
            elif free < MIN_FREE_GB:
                key, text = "memory", f"only {free:.1f} GB of memory available, {MIN_FREE_GB} GB needed"
            else:
                whys = []
                for x in LETTERS:
                    slot, why = _try(x, who, run, named=False)
                    if slot is not None:
                        return slot
                    whys.append(f"\n  {x}  {why}")
                key = text = "".join(whys)
            if key != said:
                say(f"waiting for a slot: {text}")
                said = key
            if time.monotonic() >= end:
                raise Busy(f"no free instance slot within {wait_s / 60:g} min: {text}")
            time.sleep(POLL_S)


# ---------------------------------------------------------------- status, clean, command line

def status():
    """One line per place; changes nothing."""
    lines = []
    for x in LETTERS:
        with open(lockfile(x), "a+") as f:
            try:
                fcntl.flock(f, fcntl.LOCK_SH | fcntl.LOCK_NB)
                held = False
            except BlockingIOError:
                held = True
        record = _record(x)
        if held:
            text = _holder(record)
        elif record and (not (running := _running(x)) or _carries(running, record.get("token"))):
            text = f"free: {record.get('who')} (pid {record.get('pid')}) died, the next taker cleans up"
        elif why := _in_use(x):
            text = f"busy: {why}"
        elif _stock(x):
            text = f"free (leftovers in {_folder(x)}, moved aside by the next free take or `clean`)"
        else:
            text = "free"
        lines.append(f"{x}  {text}")
    return lines


def clean():
    """Stops the units of dead holders and empties every place nobody uses."""
    lines = []
    for x in LETTERS:
        f = _lock(x)
        if f is None:
            lines.append(f"{x}  {_holder(_record(x))}")
            continue
        with f:
            if os.fstat(f.fileno()).st_size:
                _reap(x, (_record(x) or {}).get("token"))
                f.truncate(0)
            why = _in_use(x)
            done = None if why else _empty(x)
        lines.append(f"{x}  busy: {why}" if why else f"{x}  free{', ' + done if done else ''}")
    return lines


def _run(who, wait_s, command):
    slot = take(who, wait_s=wait_s, run=True)
    old = {}
    try:
        _say(f"instance {slot.letter}{f' (its earlier folder: {slot.note})' if slot.note else ''}")
        env = dict(os.environ, CYPHERDJ_TEST_INSTANZ=slot.letter, CYPHERDJ_SLOT=slot.token or "")
        # the command inherits the lock: if this wrapper is killed, the letter stays held as long as the command lives
        p = subprocess.Popen(command, env=env, pass_fds=() if slot.borrowed else (slot._file.fileno(),))
        if not slot.borrowed:
            with contextlib.suppress(OSError):                      # the command runs already: a full /dev/shm must not end the wait
                _write_page_lock(slot.letter, p.pid, slot.token)    # page tests look at the process: name the one that lives longest
        for s in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
            old[s] = signal.signal(s, lambda number, _: p.send_signal(number))
        rc = p.wait()
    finally:
        slot.release()
        for s, handler in old.items():
            signal.signal(s, handler)
    return rc if rc >= 0 else 128 - rc


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    command = []
    if "--" in argv:
        cut = argv.index("--")
        argv, command = argv[:cut], argv[cut + 1:]
    ap = argparse.ArgumentParser(prog="slots.py", description="The test instance letters as slots.")
    sub = ap.add_subparsers(dest="what", required=True)
    sub.add_parser("status")
    sub.add_parser("clean")
    r = sub.add_parser("run")
    r.add_argument("--who", required=True)
    r.add_argument("--wait", type=float, default=WAIT_MIN, metavar="MINUTES")
    a = ap.parse_args(argv)
    if a.what == "run" and not command:
        ap.error("run needs a command behind --")
    try:
        if a.what == "run":
            return _run(a.who, a.wait * 60, command)
        print("\n".join(status() if a.what == "status" else clean()))
    except Busy as e:
        _say(str(e))
        return 75
    return 0


if __name__ == "__main__":
    sys.exit(main())
