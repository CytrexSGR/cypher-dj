"""The slots of the test instance letters (tour/slots.py): systemd, the memory, the ports and the folders are stand-ins, no real instance."""
import json
import os
import shutil
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

TOOLS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, TOOLS)
from tour import slots  # noqa: E402

REAL_SYSTEMCTL = slots._systemctl
SPERRE_TS = os.path.join(TOOLS, "..", "ui", "lock.ts")


class Systemd:
    """Stand-in for `systemctl --user`: a unit is a name with a state and maybe the slot token in its environment; `stop` makes it
    inactive, every call is kept."""

    def __init__(self):
        self.units, self.calls, self.token = {}, [], {}

    def __call__(self, *args):
        self.calls.append(list(args))
        if args[0] == "list-units":      # every unit, whatever the pattern asked for: the filter of the caller is what is tested
            return "".join(f"{n} loaded {s} x description\n" for n, s in sorted(self.units.items()))
        if args[0] == "show":
            return f"CYPHERDJ_INSTANZ=x CYPHERDJ_SLOT={self.token[args[-1]]}\n" if args[-1] in self.token else "CYPHERDJ_INSTANZ=x\n"
        if args[0] == "stop":
            for n in args[1:]:
                self.units[n] = "inactive"
        return ""

    def up(self, token, *names):
        """Units started under the hold `token`; None: by somebody without a slot."""
        for n in names:
            self.units[n] = "active"
            if token:
                self.token[n] = token

    def stopped(self):
        return [n for c in self.calls if c[0] in ("stop", "reset-failed") for n in c[1:]]


@pytest.fixture
def box(tmp_path, monkeypatch):
    sysd = Systemd()
    (tmp_path / "shm").mkdir()
    (tmp_path / "run").mkdir()
    monkeypatch.setenv("XDG_RUNTIME_DIR", str(tmp_path / "run"))
    monkeypatch.setattr(slots, "SHM", tmp_path / "shm")
    monkeypatch.setattr(slots, "ASIDE", tmp_path / "aside")
    monkeypatch.setattr(slots, "POLL_S", 0.02)
    monkeypatch.setattr(slots, "QUIET_S", 0, raising=False)     # folders made a moment ago count as quiet; the test of this rule sets it
    monkeypatch.setattr(slots, "_systemctl", sysd)
    monkeypatch.setattr(slots, "_free_gb", lambda: 30.0)
    monkeypatch.setattr(slots, "_port_bound", lambda x: None)
    sysd.sound = []

    def stop_sound(x):
        sysd.sound.append(x)
        sysd.units.update({n: "inactive" for n in sysd.units if n.startswith(f"djk-private-sound-{x}-")})

    monkeypatch.setattr(slots.private_sound, "stop", stop_sound)
    sysd.tmp = tmp_path
    return sysd


def folder(box, x):
    return box.tmp / "shm" / f"cypherdj-{x}"


CHILD = """
import sys, time
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from tour import slots
slots.SHM, slots.ASIDE = Path(sys.argv[2]), Path(sys.argv[3])
slots._systemctl = lambda *a: ""
slots._free_gb = lambda: 30.0
slots._port_bound = lambda x: None
s = slots.take("child", wait_s=0)
print(s.letter, "borrowed" if s.borrowed else "own", getattr(s, "token", "-"), flush=True)
time.sleep(float(sys.argv[4]))
"""


def child(box, sleep):
    return [sys.executable, "-c", CHILD, TOOLS, str(box.tmp / "shm"), str(box.tmp / "aside"), str(sleep)]


# `slots.py run` as a real process of its own, on the stand-ins of the box
RUN = """
import sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from tour import slots
slots.SHM, slots.ASIDE = Path(sys.argv[2]), Path(sys.argv[3])
slots._systemctl = lambda *a: ""
slots._free_gb = lambda: 30.0
slots._port_bound = lambda x: None
sys.exit(slots.main(["run", "--who", "agent A", "--", *sys.argv[4:]]))
"""


def run_cli(box, *command):
    return [sys.executable, "-c", RUN, TOOLS, str(box.tmp / "shm"), str(box.tmp / "aside"), *command]


def dead_holder(box, letter="b"):
    """A hold whose process was killed: its token, with the record and the folder it left."""
    p = subprocess.Popen(child(box, 60), stdout=subprocess.PIPE, text=True)
    try:
        got, _, token = p.stdout.readline().split()
    finally:
        p.send_signal(signal.SIGKILL)
        p.wait()
    assert got == letter
    return token


def test_take_gives_the_next_free_letter_and_release_leaves_the_place_empty(box):
    a, b = slots.take("one", wait_s=0), slots.take("two", wait_s=0)
    assert [a.letter, b.letter] == ["b", "c"]
    assert (folder(box, "b") / slots.MARK).is_file()
    assert "held by one (pid %d" % os.getpid() in slots.status()[0] and os.getcwd() in slots.status()[0]
    (folder(box, "b") / "state").write_text("x")
    a.release()
    assert not folder(box, "b").exists()
    a.release()                                                 # twice is harmless
    with slots.take("three", wait_s=0) as c:
        assert c == "b"
    b.release()
    assert slots.status()[0] == "b  free"


def test_a_named_letter_that_is_held_says_who_holds_it(box):
    a = slots.take("the owner of b", "b", wait_s=0)
    with pytest.raises(slots.Busy, match="instance b is taken: held by the owner of b"):
        slots.take("other", "b")
    a.release()
    with pytest.raises(ValueError):
        slots.take("x", "j")                                    # djk-start knows a to i only


def test_a_holder_that_dies_frees_its_letter_and_the_next_take_stops_its_units(box):
    p = subprocess.Popen(child(box, 60), stdout=subprocess.PIPE, text=True)
    try:
        letter, how, token = p.stdout.readline().split()
        assert [letter, how] == ["b", "own"]
        with pytest.raises(slots.Busy, match="held by child"):
            slots.take("me", "b")
        (folder(box, "b") / "bus").write_text("x")
    finally:
        p.send_signal(signal.SIGKILL)
        p.wait()
    box.up(token, "cypherdj-kern-b.service", "djk-private-sound-b-pipewire.service")
    box.units.update({"cypherdj-leitstand-b.service": "failed",
                      "cypherdj-kern.service": "active", "cypherdj-oberflaeche.service": "active",
                      "cypherdj-wirt-bass.service": "active", "cypherdj-kern-c.service": "active"})
    assert "died" in slots.status()[0]
    s = slots.take("me", "b")
    assert sorted(box.stopped()) == sorted(["cypherdj-kern-b.service", "cypherdj-leitstand-b.service"] * 2)    # stop and reset-failed
    assert box.sound == ["b"]
    assert not (folder(box, "b") / "bus").exists() and not slots.ASIDE.exists(), "the runner's own leftovers are removed"
    s.release()


def test_the_studio_units_without_a_letter_are_never_stopped(box):
    studio = ["cypherdj-kern.service", "cypherdj-leitstand.service", "cypherdj-wirt-melodie.service", "cypherdj-load-guard.service",
              "cypherdj-wirt-arr1.service"]
    box.units.update({n: "active" for n in studio})
    for x in slots.LETTERS:
        slots.lockfile(x).write_text(json.dumps({"who": "dead", "pid": 2 ** 22 + 1, "since": "-", "cwd": "-", "token": f"t{x}"}))
        box.up(f"t{x}", f"cypherdj-kern-{x}.service")
    held = [slots.take("me", wait_s=0) for _ in slots.LETTERS]
    for s in held:
        s.release()
    slots.clean()
    assert box.stopped() and not set(box.stopped()) & set(studio)
    assert all(box.units[n] == "active" for n in studio)


def test_running_units_without_a_holder_keep_the_letter_taken(box):
    box.units["cypherdj-kern-b.service"] = "active"
    box.units["djk-private-sound-c-pulse.service"] = "activating"      # an older runner that is still starting its instance
    with pytest.raises(slots.Busy, match="cypherdj-kern-b.service"):
        slots.take("me", "b")
    s = slots.take("me", wait_s=0)
    assert s.letter == "d" and box.stopped() == []
    s.release()


def _start_of(pid):
    s = Path(f"/proc/{pid}/stat").read_text()
    return s[s.rindex(")") + 2:].split()[19]


def test_the_lock_of_a_page_test_keeps_the_letter_taken_as_long_as_its_writer_lives(box):
    lock = box.tmp / "shm" / "cypherdj-testinstanz-b.sperre"
    writer = subprocess.Popen(["sleep", "60"])                         # not our parent: in a sealed box that is pid 1
    try:
        lock.write_text(json.dumps({"pid": writer.pid, "start": _start_of(writer.pid)}))
        with pytest.raises(slots.Busy, match="page test lock"):
            slots.take("me", "b")
    finally:
        writer.kill()
        writer.wait()
    lock.write_text("not json")                                        # unreadable counts as taken
    with pytest.raises(slots.Busy, match="page test lock"):
        slots.take("me", "b")
    lock.write_text(json.dumps({"pid": 2 ** 22 + 1, "start": "5"}))    # its writer is gone: it is taken over, as ui/lock.ts does
    slots.take("me", "b").release()
    assert not lock.exists()


@pytest.mark.skipif(not shutil.which("node"), reason="node missing")
def test_whether_a_page_lock_lives_is_judged_as_ui_sperre_ts_judges_it(box):
    """A lock without `start`, one with the start time of another process of the same pid, pid 1: orphans there, so free here as well."""
    pid, start = os.getpid(), _start_of(os.getpid())
    for record in ({"pid": pid, "start": start}, {"pid": pid}, {"pid": pid, "start": "1"}, {"pid": pid, "start": int(start)},
                   {"pid": 1, "start": _start_of(1)}, {"pid": str(pid), "start": start}, {"pid": 2 ** 22 + 1, "start": start}):
        lock = box.tmp / "page.sperre"
        lock.write_text(json.dumps(record))
        js = f"import({json.dumps(SPERRE_TS)}).then((m) => {{ try {{ m.nimmSperre({json.dumps(str(lock))}); console.log('orphan') }} " \
             "catch (e) { if (!(e instanceof m.SperreBelegt)) throw e; console.log('lives') } })"
        theirs = subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True).stdout.strip()
        lock.write_text(json.dumps(record))
        assert ("lives" if slots._page_lock_lives(lock) else "orphan") == theirs, record


def test_a_held_letter_carries_the_page_lock_so_a_later_page_test_is_refused(box):
    lock = box.tmp / "shm" / "cypherdj-testinstanz-b.sperre"
    s = slots.take("me", "b")
    record = json.loads(lock.read_text())
    assert record == {"pid": os.getpid(), "start": _start_of(os.getpid()), "slot": s.token}
    s.release()
    assert not lock.exists()


def test_release_leaves_what_others_started_on_the_letter_after_it_was_taken(box):
    s = slots.take("tour", "b")
    box.up(None, "cypherdj-kern-b.service", "cypherdj-leitstand-b.service")     # a start by hand, without a slot
    (folder(box, "b") / "their-recording").write_text("x")
    s.release()
    assert box.stopped() == [] and box.sound == []
    assert (folder(box, "b") / "their-recording").exists() and not (folder(box, "b") / slots.MARK).exists()
    with pytest.raises(slots.Busy, match="running units without a holder"):
        slots.take("next", "b")


def test_a_start_without_slots_after_the_holder_died_is_neither_stopped_nor_emptied(box):
    for cleanup in (lambda: slots.take("next", "b"), slots.clean):
        dead_holder(box)
        shutil.rmtree(folder(box, "b"))
        box.up(None, "cypherdj-kern-b.service", "cypherdj-leitstand-b.service")    # hours later, by hand or by an older runner
        folder(box, "b").mkdir()
        (folder(box, "b") / "hand.token").write_text("foreign")
        assert "busy" in slots.status()[0]
        try:
            cleanup()
        except slots.Busy:
            pass
        assert box.stopped() == [] and (folder(box, "b") / "hand.token").read_text() == "foreign"
        box.units.clear()
        shutil.rmtree(folder(box, "b"))


def test_one_unit_with_the_token_makes_the_helpers_without_it_the_holds_as_well(box):
    s = slots.take("tour", "b")
    box.up(s.token, "cypherdj-kern-b.service")
    box.up(None, "cypherdj-setmitschnitt-b.service")        # the page starts the recorder itself
    s.release()
    assert sorted(set(box.stopped())) == ["cypherdj-kern-b.service", "cypherdj-setmitschnitt-b.service"]
    assert not folder(box, "b").exists()


def test_the_command_of_a_killed_run_keeps_the_letter_until_it_ends(box):
    lock = box.tmp / "shm" / "cypherdj-testinstanz-b.sperre"
    p = subprocess.Popen(run_cli(box, "sh", "-c", "echo $$; exec sleep 60"), stdout=subprocess.PIPE, text=True)
    command = int(p.stdout.readline())
    try:
        _until(lambda: json.loads(lock.read_text())["pid"] == command)      # the wrapper names the command right after it started it
        p.send_signal(signal.SIGKILL)
        p.wait()
        with pytest.raises(slots.Busy, match="held by agent A"):
            slots.take("agent B", "b")
        assert json.loads(lock.read_text())["pid"] == command, "page tests see the living command, not the dead wrapper"
    finally:
        os.kill(command, signal.SIGKILL)
    _until(lambda: not Path(f"/proc/{command}").exists())      # reaped: a zombie still has its start time
    slots.take("agent B", "b").release()


def test_a_process_the_command_leaves_behind_does_not_keep_the_letter(box):
    out = subprocess.run(run_cli(box, "sh", "-c", "sleep 30 >/dev/null 2>&1 & echo $!"), capture_output=True, text=True)
    try:
        assert out.returncode == 0
        slots.take("next", "b").release()
    finally:
        os.kill(int(out.stdout), signal.SIGKILL)


def test_without_a_user_systemd_status_and_run_say_so_and_give_75(box, monkeypatch, capfd):
    monkeypatch.setattr(slots, "_systemctl", REAL_SYSTEMCTL)
    real = subprocess.run
    for answer in (lambda args: subprocess.CompletedProcess(args, 1, "", "Failed to connect to bus"), FileNotFoundError):
        def run(args, *a, **k):
            if args[0] != "systemctl":
                return real(args, *a, **k)
            if answer is FileNotFoundError:
                raise FileNotFoundError("systemctl")
            return answer(args)
        monkeypatch.setattr(slots.subprocess, "run", run)
        for argv in (["status"], ["clean"], ["run", "--who", "t", "--", "true"]):
            assert slots.main(argv) == 75, argv
            assert "systemctl" in capfd.readouterr().err or answer is not FileNotFoundError


def test_a_folder_that_cannot_be_removed_is_copied_once(box, monkeypatch):
    folder(box, "b").mkdir()
    (folder(box, "b") / "big").write_text("x")
    monkeypatch.setattr(slots, "remove_tree", lambda p: None)     # as if nothing in it could be deleted
    held = [slots.take(who, wait_s=0) for who in ("one", "two")]
    assert [s.letter for s in held] == ["b", "c"] and len(list(slots.ASIDE.iterdir())) == 1
    monkeypatch.undo()
    for s in held:
        s._file.close()


def test_a_top_folder_without_write_permission_is_emptied(box):
    folder(box, "b").mkdir()
    (folder(box, "b") / "big").write_text("x")
    folder(box, "b").chmod(0o555)
    s = slots.take("me", wait_s=0)
    assert s.letter == "b" and len(list(slots.ASIDE.iterdir())) == 1
    assert sorted(p.name for p in (box.tmp / "shm").iterdir() if "cypherdj-b" in p.name) == ["cypherdj-b"]
    s.release()


def test_a_copy_that_fails_leaves_no_half_copy_and_the_folder_where_it_was(box, monkeypatch):
    folder(box, "b").mkdir()
    (folder(box, "b") / "theirs").write_text("x")

    def half(src, dst, **_):
        os.makedirs(dst)
        Path(dst, "part").write_text("p")
        raise shutil.Error("disk full")

    monkeypatch.setattr(slots.shutil, "copytree", half)
    for _ in range(3):
        s = slots.take("me", wait_s=0)
        assert s.letter == "c"
        s.release()
    assert list(slots.ASIDE.iterdir()) == [] and (folder(box, "b") / "theirs").exists()


def test_a_foreign_folder_that_is_still_being_written_counts_as_taken(box, monkeypatch):
    monkeypatch.setattr(slots, "QUIET_S", 60)
    (folder(box, "b") / "out").mkdir(parents=True)
    (folder(box, "b") / "out" / "1.data").write_text("x")
    for p in (folder(box, "b") / "out", folder(box, "b")):
        os.utime(p, (time.time() - 600,) * 2)                     # only a file deep inside is new
    assert "written" in slots.status()[0]
    s = slots.take("me", wait_s=0)
    assert s.letter == "c" and not slots.ASIDE.exists()
    s.release()
    os.utime(folder(box, "b") / "out" / "1.data", (time.time() - 600,) * 2)
    s = slots.take("me", wait_s=0)
    assert s.letter == "b" and len(list(slots.ASIDE.iterdir())) == 1
    s.release()


def test_a_link_in_place_of_the_folder_is_not_followed(box):
    studio = box.tmp / "shm" / "cypherdj"
    (studio / "inhalt").mkdir(parents=True)
    (studio / "hand.token").write_text("studio")
    (studio / "inhalt").chmod(0o750)
    folder(box, "b").symlink_to(studio)
    s = slots.take("me", wait_s=0)
    assert s.letter == "c" and folder(box, "b").is_symlink()
    s.release()
    slots.clean()
    slots.remove_tree(str(folder(box, "b")))
    assert (studio / "inhalt").stat().st_mode & 0o777 == 0o750 and (studio / "hand.token").exists() and not slots.ASIDE.exists()


def test_the_letter_a_is_not_handed_out(box):
    assert slots.LETTERS == "bcdef"


def test_a_named_take_refuses_stock_it_did_not_create(box):
    folder(box, "b").mkdir()
    (folder(box, "b") / "hand.token").write_text("x")
    with pytest.raises(slots.Busy, match="did not create"):
        slots.take("me", "b")
    assert (folder(box, "b") / "hand.token").exists() and not slots.ASIDE.exists()
    assert not (box.tmp / "shm" / "cypherdj-testinstanz-b.sperre").exists()


def test_a_bound_port_keeps_the_letter_taken(box, monkeypatch):
    monkeypatch.setattr(slots, "_port_bound", lambda x: 49300 if x == "b" else None)
    with pytest.raises(slots.Busy, match="port 49300"):
        slots.take("me", "b")


def test_leftovers_of_others_are_moved_aside_and_never_deleted(box):
    d = folder(box, "b") / "store" / "v1"
    d.mkdir(parents=True)
    (d / "basis.f32").write_bytes(b"0123")
    (d / "basis.f32").chmod(0o444)
    d.chmod(0o555)
    (folder(box, "b") / "projekte").symlink_to("tour/projekte")
    os.mkfifo(folder(box, "b") / "pipe")
    assert "leftovers" in slots.status()[0]
    s = slots.take("me", wait_s=0)
    assert s.letter == "b" and "moved to" in s.note
    assert sorted(os.listdir(folder(box, "b"))) == [slots.MARK]
    [moved] = list(slots.ASIDE.iterdir())
    assert moved.name.endswith("cypherdj-b") and (moved / "store" / "v1" / "basis.f32").read_bytes() == b"0123"
    assert (moved / "projekte").is_symlink()
    s.release()


def test_clean_reaps_dead_holders_and_empties_free_places_only(box):
    held = slots.take("alive", "c")
    (folder(box, "c") / "bus").write_text("x")
    folder(box, "d").mkdir()
    (folder(box, "d") / "theirs").write_text("x")
    folder(box, "e").mkdir()
    (folder(box, "e") / "theirs").write_text("x")
    box.units["cypherdj-kern-e.service"] = "active"
    out = "\n".join(slots.clean())
    assert (folder(box, "c") / "bus").exists() and "held by alive" in out
    assert not folder(box, "d").exists() and "moved to" in out
    assert (folder(box, "e") / "theirs").exists() and "cypherdj-kern-e.service" in out
    held.release()


def test_status_is_one_line_per_place_and_changes_nothing(box):
    folder(box, "d").mkdir()
    (folder(box, "d") / "theirs").write_text("x")
    lines = slots.status()
    assert [z.split()[0] for z in lines] == list(slots.LETTERS)
    assert (folder(box, "d") / "theirs").exists() and box.stopped() == []


def _waiter(name, got, errors):
    def run():
        try:
            s = slots.take(name, wait_s=20, say=lambda _: None)
            got.append((name, s))
        except Exception as e:  # noqa: BLE001
            errors.append(e)
    t = threading.Thread(target=run, daemon=True)
    t.start()
    return t


def _until(f):
    end = time.monotonic() + 10
    while not f():
        assert time.monotonic() < end
        time.sleep(0.01)


def test_waiters_are_served_in_the_order_they_came(box):
    held = [slots.take(f"h{x}", x, wait_s=0) for x in slots.LETTERS]
    got, errors = [], []
    tickets = lambda: len([p for p in (slots.runtime() / "queue").glob("[0-9]*")])
    for n, name in enumerate(("first", "second", "third"), 1):
        _waiter(name, got, errors)
        _until(lambda: tickets() == n)
    for n, s in enumerate(held[:3], 1):
        s.release()
        _until(lambda: len(got) == n)
    assert [g[0] for g in got] == ["first", "second", "third"] and not errors
    for s in [g[1] for g in got] + held[3:]:
        s.release()


def test_a_waiter_sees_who_holds_and_gives_up_after_its_wait(box):
    held = [slots.take(f"agent {x}", x, wait_s=0) for x in slots.LETTERS]
    said = []
    with pytest.raises(slots.Busy, match="no free instance slot"):
        slots.take("late", wait_s=0.2, say=said.append)
    assert len(said) == 1 and "held by agent b" in said[0] and f"held by agent {slots.LETTERS[-1]}" in said[0]
    assert not list((slots.runtime() / "queue").glob("[0-9]*"))
    for s in held:
        s.release()


def test_the_ticket_of_a_dead_waiter_does_not_block(box):
    (slots.runtime() / "queue").mkdir(parents=True)
    (slots.runtime() / "queue" / ("0" * 20 + "-1")).write_text("")
    slots.take("me", wait_s=0).release()


def test_with_less_than_4_gb_free_the_next_one_waits(box, monkeypatch):
    free = [3.9]
    monkeypatch.setattr(slots, "_free_gb", lambda: free[0])
    said = []
    with pytest.raises(slots.Busy):
        slots.take("me", wait_s=0.1, say=said.append)
    assert "3.9 GB" in said[0]
    free[0] = 4.0
    slots.take("me", wait_s=0).release()


def test_run_puts_the_letter_into_the_environment_and_releases_it(box, capfd):
    rc = slots.main(["run", "--who", "t", "--", sys.executable, "-c",
                     "import os,sys; print(os.environ['CYPHERDJ_TEST_INSTANZ']); sys.exit(3)"])
    assert rc == 3 and capfd.readouterr().out.strip() == "b"
    assert slots.status()[0] == "b  free" and not folder(box, "b").exists()


def test_a_command_under_run_uses_the_letter_of_its_parent(box, capfd):
    show = "import os; print(os.environ.get('CYPHERDJ_SLOT'))"
    assert slots.main(["run", "--who", "t", "--", "sh", "-c", '"$@"; "$0" -c "' + show + '"', sys.executable, *child(box, 0)]) == 0
    letter, how, token, in_env = capfd.readouterr().out.split()
    assert [letter, how] == ["b", "borrowed"] and token == in_env and len(token) >= 8


def test_run_gives_75_when_no_slot_comes_free(box, capfd):
    held = [slots.take("h", x, wait_s=0) for x in slots.LETTERS]
    assert slots.main(["run", "--who", "t", "--wait", "0", "--", "true"]) == 75
    for s in held:
        s.release()
