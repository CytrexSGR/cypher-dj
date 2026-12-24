"""djk/tools/check.py and djk/tools/test_box.sh: selection, cap, report and the rules of the box. Nothing here skips (the py-tools skip ceiling
is 0): the box script runs against stand-ins for systemd-run and bwrap, so its logic is checked in a container and inside a box as well."""
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import check  # noqa: E402

REPO = check.REPO
SCRIPT = (TOOLS / "test_box.sh").read_text()
UID = os.getuid()


# ---- selection

def test_a_changed_test_file_selects_itself():
    a = check.waehle(["djk/ui/tests/storage_inventory.test.mjs"])
    assert "djk/ui/tests/storage_inventory.test.mjs" in a.tests
    assert not a.typen and not a.uebersetzt


def test_a_source_selects_its_tests_and_the_type_check():
    a = check.waehle(["djk/ui/paths.ts"])
    assert a.typen
    assert any(t.startswith("djk/ui/tests/") for t in a.tests)
    assert all((REPO / t).is_file() for t in a.tests)


def test_a_suite_the_plan_runs_whole_is_expanded_to_its_files():
    files = check.suite_dateien("mock_core")
    assert files and all(f.startswith("djk/contract/mock_core/tests/") and f.endswith(".test.mjs") for f in files)
    assert "djk/tools/tests/test_check.py" in check.suite_dateien("py-tools")
    assert check.suite_dateien("instruments") is None


def test_a_change_the_gate_escalates_on_still_runs_the_tests_that_name_it():
    a = check.waehle(["djk/tools/betroffen.py"])
    assert "djk/tools/tests/test_betroffen.py" in a.tests
    assert any("everything" in h for h in a.hinweise)


def test_a_core_source_names_compiled_suites_and_targets():
    a = check.waehle(["djk/core/src/osc.cpp"])
    assert "core" in a.uebersetzt
    assert any("osc" in z for z in check.kern_ziele(["djk/core/src/osc.cpp"]))


def test_named_files_a_test_is_itself_a_source_is_its_tests():
    assert check.waehle_dateien(["djk/tools/tests/test_check.py"]).tests == {"djk/tools/tests/test_check.py"}
    assert "djk/tools/tests/test_check.py" in check.waehle_dateien(["djk/tools/check.py"]).tests


def test_how_a_file_is_started():
    cwd, argv, env = check.lauf_von("djk/tools/tests/test_check.py")
    assert cwd == REPO / "djk/tools" and argv[1:3] == ["-m", "pytest"] and argv[-1] == "tests/test_check.py"
    serial = check.alles_verteilen.lies_serial(REPO / "djk/ui/tests/serial.txt")[0]
    cwd, argv, env = check.lauf_von(f"djk/ui/tests/{serial}")
    assert cwd == REPO / "djk/ui" and argv[0] == "node" and env["CYPHERDJ_STAPEL_INSTANZ"] == "i"


# ---- order and caps

def test_longest_first_and_small_files_share_a_box():
    sek = {"a": 100.0, "b": 1.0, "c": 2.0, "d": 20.0, "e": 3.0}
    packs = check.buendle(sorted(sek), sek.get)
    assert packs == [["a"], ["d"], ["e", "c", "b"]]


def test_one_call_uses_at_most_four_boxes():
    lock, now, peak = threading.Lock(), [0], [0]

    def box(script, mem):
        with lock:
            now[0] += 1
            peak[0] = max(peak[0], now[0])
        time.sleep(0.05)
        with lock:
            now[0] -= 1
        return 0, fake_output(script, 0), ""

    check.fahre([f"djk/tools/tests/test_{i}.py" for i in range(12)], lambda r: 60.0, box, 4)
    assert peak[0] == 4


def fake_output(script, rc, body="1 passed in 0.1s"):
    mark = script.split('echo "', 1)[1].split()[0]
    n = script.count(f"{mark} begin ")
    return "".join(f"{mark} begin {i} 10.0\n{body}\n{mark} end {i} {rc} 12.5\n" for i in range(n))


def test_a_red_file_runs_once_more_alone_and_green_means_flaky():
    calls = []

    def box(script, mem):
        calls.append(script)
        red = len(calls) == 1
        body = "FAILED tests/test_x.py::test_y - AssertionError: boom\n1 failed in 0.1s" if red else "1 passed in 0.1s"
        return 0, fake_output(script, 1 if red else 0, body), ""

    res = check.fahre(["djk/tools/tests/test_x.py"], lambda r: 60.0, box, 4)
    assert len(calls) == 2
    assert res[0].rc == 0 and res[0].flaky == ["test_y"] and res[0].seconds == 2.5


def test_a_box_that_ends_early_is_a_failure():
    res = check.fahre(["djk/tools/tests/test_x.py"], lambda r: 60.0, lambda s, m: (137, "", "Killed"), 4)
    assert res[0].rc != 0 and "did not finish" in res[0].failures[0][1][0]


# ---- reading the output of a test file

NODE = """TAP version 13
# Subtest: outer
    # Subtest: inner thing
    not ok 1 - inner thing
      ---
      duration_ms: 1.2
      failureType: 'testCodeFailure'
      error: |-
        Expected values to be strictly equal:

        1 !== 2
      code: 'ERR_ASSERTION'
      ...
    1..1
not ok 1 - outer
  ---
  failureType: 'subtestsFailed'
  error: '1 subtest failed'
  ...
# tests 2
# pass 0
# fail 1
# cancelled 0
# skipped 1
"""


def test_node_output_gives_counts_and_the_failing_test_itself():
    passed, failed, skipped, failures = check.lies_node(NODE)
    assert (passed, failed, skipped) == (0, 1, 1)
    assert failures == [("inner thing", ["Expected values to be strictly equal:", "1 !== 2"])]


def test_pytest_output_gives_counts_and_messages():
    text = "FAILED tests/test_a.py::test_b - assert 1 == 2\n=== 1 failed, 3 passed, 2 skipped in 0.2s ===\n"
    assert check.lies_pytest(text) == (3, 1, 2, [("test_b", ["assert 1 == 2"])])


# ---- report

def result(path, rc=0, seconds=1.0, **kw):
    return check.Ergebnis(path, rc, seconds, "", passed=kw.get("passed", 1), failed=int(rc != 0), skipped=0,
                          failures=kw.get("failures", []), flaky=kw.get("flaky", []))


def test_the_report_is_short_and_names_what_matters():
    results = [result(f"djk/ui/tests/f{i}.test.mjs", rc=1, seconds=i, failures=[(f"name {i}", [f"message {i}", "second", "third"])])
               for i in range(40)]
    lines = check.bericht(results, {}, [], [], Path("/x/log"), 12.0, "abc123")
    assert len(lines) <= 25
    text = "\n".join(lines)
    assert "RED" in lines[0] and "djk/ui/tests/f0.test.mjs :: name 0" in text and "message 0" in text
    assert "more failing" in text and "/x/log" in lines[-1]
    assert "f39.test.mjs 39" in text


def test_green_and_flaky_are_green_and_flaky_is_named():
    lines = check.bericht([result("djk/ui/tests/a.test.mjs", flaky=["sometimes"])], {"pins": (0, "")}, [], [], Path("/x/log"), 1.0, "abc")
    assert "GREEN" in lines[0] and any("flaky" in z and "sometimes" in z for z in lines)
    assert check.rueckgabe([result("a")], {"pins": (0, "")}) == 0
    assert check.rueckgabe([result("a")], {"pins": (1, "DRIFT x")}) == 1
    assert check.rueckgabe([result("a", rc=1)], {}) == 1


def test_usage_errors_return_2():
    r = subprocess.run([sys.executable, str(TOOLS / "check.py"), "no/such/file.py"], capture_output=True, text=True)
    assert r.returncode == 2 and "no such file" in r.stderr


# ---- the box script, against stand-ins for systemd-run and bwrap

def stand_ins(tmp_path, cap):
    """A copy of test_box.sh with its own mark folder and cap, and a PATH with a systemd-run and a bwrap that only write down their arguments."""
    assert SCRIPT.count("\nMAX=") == 1 and SCRIPT.count("\nU=/run/user/") == 1
    lines = [f"MAX={cap}" if z.startswith("MAX=") else f"U={tmp_path}/run" if z.startswith("U=/run/user/") else z for z in SCRIPT.splitlines()]
    box = tmp_path / "test_box.sh"
    box.write_text("\n".join(lines) + "\n")
    bin_ = tmp_path / "bin"
    bin_.mkdir()
    (bin_ / "systemd-run").write_text('#!/bin/sh\nfor a; do [ "$a" = nice ] && break; [ "$a" = true ] && exit 0; shift; done\nexec "$@"\n')
    (bin_ / "bwrap").write_text('#!/bin/bash\nprintf "%s\\n" "$@" > "$STAND_IN/bwrap.args"\n'
                               'while [ $# -gt 0 ] && [ "$1" != --chdir ]; do shift; done\n[ $# -gt 0 ] || exit 0\nshift 2; exec "$@"\n')
    for f in bin_.iterdir():
        f.chmod(0o755)
    home = tmp_path / "home"
    for d in (".config/cypherdj", ".config/cypherdj-b", "cypherdj", ".cache/cypherdj", ".local/share/cypherdj/surge-daten"):
        (home / d).mkdir(parents=True)
    env = {**os.environ, "PATH": f"{bin_}:{os.environ['PATH']}", "HOME": str(home), "STAND_IN": str(tmp_path)}
    return box, env, home


def test_the_box_seals_and_hides(tmp_path):
    box, env, home = stand_ins(tmp_path, 3)
    r = subprocess.run(["bash", str(box), "sh", "-c", "echo ran; exit 7"], cwd=REPO, env=env, capture_output=True, text=True)
    assert (r.returncode, r.stdout) == (7, "ran\n"), r.stderr
    args = (tmp_path / "bwrap.args").read_text().split("\n")
    pairs = list(zip(args, args[1:]))
    assert "--unshare-net" in args and ("--ro-bind", "/") in pairs and ("--dev", "/dev") in pairs
    writable = [b for a, b in pairs if a == "--bind"]
    assert writable and set(writable) <= {str(REPO), f"/tmp/claude-{UID}"}
    hidden = {b for a, b in pairs if a == "--tmpfs"}
    for d in (".config/cypherdj", ".config/cypherdj-b", "cypherdj", ".cache/cypherdj", ".local/share/cypherdj"):
        assert str(home / d) in hidden
    assert {"/tmp", "/dev/shm", str(tmp_path / "run")} <= hidden
    surge = str(home / ".local/share/cypherdj/surge-daten")     # installed factory patches, not the owner's work: back, read only, on top
    assert ("--ro-bind", surge) in pairs and args.index(surge) > args.index(str(home / ".local/share/cypherdj"))


def until(condition, seconds=60.0):
    end = time.time() + seconds
    while not condition():
        assert time.time() < end, "waited too long"
        time.sleep(0.05)


def test_the_machine_wide_cap_makes_the_next_box_wait(tmp_path):
    box, env, _ = stand_ins(tmp_path, 1)
    alone = f"mkdir {tmp_path}/inside || exit 9; sleep 0.5; rmdir {tmp_path}/inside"       # 9: a second command ran beside it
    procs = [subprocess.Popen(["bash", str(box), "sh", "-c", alone], cwd=REPO, env=env) for _ in range(3)]
    assert [p.wait(timeout=60) for p in procs] == [0, 0, 0]


def test_a_queued_box_whose_caller_died_never_runs(tmp_path):
    box, env, _ = stand_ins(tmp_path, 1)
    held, go, late = tmp_path / "held", tmp_path / "go", tmp_path / "late"
    holder = subprocess.Popen(["bash", str(box), "sh", "-c", f"touch {held}; while [ ! -e {go} ]; do sleep 0.1; done"], cwd=REPO, env=env)
    try:
        until(held.exists)
        caller = subprocess.run(["bash", "-c", f"bash {box} touch {late} >/dev/null 2>&1 & echo $!; sleep 4"], cwd=REPO, env=env,
                                capture_output=True, text=True, check=True)
        until(lambda: not Path(f"/proc/{caller.stdout.strip()}").exists())    # it gives up while the mark is still held
    finally:
        go.touch()
    assert holder.wait(timeout=60) == 0 and not late.exists()


def test_without_bwrap_or_a_user_manager_the_command_runs_unboxed_with_one_line(tmp_path):
    box, env, _ = stand_ins(tmp_path, 1)
    (tmp_path / "bin/systemd-run").write_text("#!/bin/sh\nexit 1\n")
    r = subprocess.run(["bash", str(box), "-m", "1G", "--", "echo", "ran"], cwd=REPO, env=env, capture_output=True, text=True)
    assert (r.returncode, r.stdout) == (0, "ran\n")
    assert r.stderr.strip().count("\n") == 0 and "unboxed" in r.stderr
    assert not (tmp_path / "bwrap.args").exists()


# ---- the real box: from outside it, or from inside one

PROBE = """
import os, socket, sys
home = os.path.expanduser("~")
s = socket.socket(); s.settimeout(1)
print("listener", s.connect_ex(("127.0.0.1", int(sys.argv[1]))) == 0)
print("home writable", os.access(home, os.W_OK))
print("sound", os.path.exists("/dev/snd"), os.path.exists(f"/run/user/{os.getuid()}/pipewire-0"))
print("settings", os.path.isdir(f"{home}/.config/cypherdj") and len(os.listdir(f"{home}/.config/cypherdj")))
print("worktree writable", os.access(sys.argv[2], os.W_OK))
"""


def test_the_studio_is_out_of_reach_and_the_home_folder_read_only():
    import socket
    boxed = Path(f"/run/user/{UID}/boxed").is_dir()
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        r = subprocess.run(["bash", str(TOOLS / "test_box.sh"), sys.executable, "-c", PROBE, str(listener.getsockname()[1]), str(REPO)],
                           cwd=REPO, capture_output=True, text=True, timeout=600)
    assert r.returncode == 0, r.stderr
    said = dict(z.rsplit(" ", 1) for z in r.stdout.splitlines() if not z.startswith("sound"))
    if "unboxed" in r.stderr:
        assert said["listener"] == "True"      # a container or another computer: the command ran as before
        return
    assert said["home writable"] == "False" and said["worktree writable"] == "True"
    assert "sound False False" in r.stdout and said["settings"] in ("False", "0")
    if not boxed:                              # inside a box the test's own listener is in the same network
        assert said["listener"] == "False"
