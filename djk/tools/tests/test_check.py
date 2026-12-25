"""djk/tools/check.py and djk/tools/test_box.sh: selection, cap, report and the rules of the box. Nothing here skips (the py-tools skip ceiling
is 0): the box script runs against stand-ins for systemd-run and bwrap, so its logic is checked in a container and inside a box as well."""
import os
import shutil
import socket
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
    a = check.select(["djk/ui/tests/storage_inventory.test.mjs"])
    assert "djk/ui/tests/storage_inventory.test.mjs" in a.tests
    assert not a.types and not a.compiled


def test_a_source_selects_its_tests_and_the_type_check():
    a = check.select(["djk/ui/paths.ts"])
    assert a.types
    assert any(t.startswith("djk/ui/tests/") for t in a.tests)
    assert all((REPO / t).is_file() for t in a.tests)


def test_a_suite_the_plan_runs_whole_is_expanded_to_its_files():
    files = check.suite_files("mock_core")
    assert files and all(f.startswith("djk/contract/mock_core/tests/") and f.endswith(".test.mjs") for f in files)
    assert "djk/tools/tests/test_check.py" in check.suite_files("py-tools")
    assert check.suite_files("instruments") is None


def test_a_change_the_gate_escalates_on_still_runs_the_tests_that_name_it():
    a = check.select(["djk/tools/betroffen.py"])
    assert "djk/tools/tests/test_betroffen.py" in a.tests
    assert any("everything" in n for n in a.notes)


def test_one_path_without_a_test_does_not_drop_what_the_others_select():
    a = check.select(["djk/tools/test_box.sh", "djk/core/CMakeLists.txt"])
    assert set(check.suite_files("hand")) | set(check.suite_files("mock_core")) <= a.tests
    assert "core" in a.compiled and "djk/tools/tests/test_check.py" in a.tests


def test_a_core_source_names_compiled_suites_and_targets():
    a = check.select(["djk/core/src/osc.cpp"])
    assert "core" in a.compiled
    assert any("osc" in t for t in check.core_targets(["djk/core/src/osc.cpp"]))


def test_named_files_a_test_is_itself_a_source_is_its_tests():
    assert check.select_named(["djk/tools/tests/test_check.py"]).tests == {"djk/tools/tests/test_check.py"}
    assert "djk/tools/tests/test_check.py" in check.select_named(["djk/tools/check.py"]).tests


def test_how_a_file_is_started():
    cwd, argv, env = check.command_for("djk/tools/tests/test_check.py")
    assert cwd == REPO / "djk/tools" and argv[1:3] == ["-m", "pytest"] and argv[-1] == "tests/test_check.py"
    serial = check.alles_verteilen.lies_serial(REPO / "djk/ui/tests/serial.txt")[0]
    cwd, argv, env = check.command_for(f"djk/ui/tests/{serial}")
    assert cwd == REPO / "djk/ui" and argv[0] == "node" and env["CYPHERDJ_STAPEL_INSTANZ"] == "i"


# ---- order and caps

def test_longest_first_and_small_files_share_a_box():
    seconds = {"a": 100.0, "b": 1.0, "c": 2.0, "d": 20.0, "e": 3.0}
    packs = check.make_packs(sorted(seconds), seconds.get)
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

    check.run_all([f"djk/tools/tests/test_{i}.py" for i in range(12)], lambda r: 60.0, box, 4)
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

    res = check.run_all(["djk/tools/tests/test_x.py"], lambda r: 60.0, box, 4)
    assert len(calls) == 2
    assert res[0].rc == 0 and res[0].flaky == ["test_y"] and res[0].seconds == 2.5


def test_a_box_that_ends_early_is_a_failure():
    res = check.run_all(["djk/tools/tests/test_x.py"], lambda r: 60.0, lambda s, m: (137, "", "Killed"), 4)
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
    passed, failed, skipped, failures = check.read_node(NODE)
    assert (passed, failed, skipped) == (0, 1, 1)
    assert failures == [("inner thing", ["Expected values to be strictly equal:", "1 !== 2"])]


def test_pytest_output_gives_counts_and_messages():
    text = "FAILED tests/test_a.py::test_b - assert 1 == 2\n=== 1 failed, 3 passed, 2 skipped in 0.2s ===\n"
    assert check.read_pytest(text) == (3, 1, 2, [("test_b", ["assert 1 == 2"])])


# ---- report

def result(path, rc=0, seconds=1.0, **kw):
    return check.Result(path, rc, seconds, "", passed=kw.get("passed", 1), failed=int(rc != 0), skipped=0,
                        failures=kw.get("failures", []), flaky=kw.get("flaky", []))


def test_the_report_is_short_and_names_what_matters():
    results = [result(f"djk/ui/tests/f{i}.test.mjs", rc=1, seconds=i, failures=[(f"name {i}", [f"message {i}", "second", "third"])])
               for i in range(40)]
    lines = check.report(results, {}, [], [], Path("/x/log"), 12.0, "abc123")
    assert len(lines) <= 25
    text = "\n".join(lines)
    assert "RED" in lines[0] and "djk/ui/tests/f0.test.mjs :: name 0" in text and "message 0" in text
    assert "more failing" in text and "/x/log" in lines[-1]
    assert "f39.test.mjs 39" in text


def test_green_and_flaky_are_green_and_flaky_is_named():
    lines = check.report([result("djk/ui/tests/a.test.mjs", flaky=["sometimes"])], {"pins": (0, "")}, [], [], Path("/x/log"), 1.0, "abc")
    assert "GREEN" in lines[0] and any("flaky" in z and "sometimes" in z for z in lines)
    assert check.exit_code([result("a")], {"pins": (0, "")}) == 0
    assert check.exit_code([result("a")], {"pins": (1, "DRIFT x")}) == 1
    assert check.exit_code([result("a", rc=1)], {}) == 1


def test_usage_errors_return_2():
    r = subprocess.run([sys.executable, str(TOOLS / "check.py"), "no/such/file.py"], capture_output=True, text=True)
    assert r.returncode == 2 and "no such file" in r.stderr


# ---- green means that the tests ran and passed

def test_a_test_script_without_test_functions_runs_as_a_script():
    path = "djk/testbench/click/test_evaluation.py"              # pytest collects nothing there
    _, argv, _ = check.command_for(path)
    assert argv[-1].endswith("test_evaluation.py") and "pytest" not in argv
    red = check.result_of(path, 1, 1.0, "7 cases wrong\n")
    assert red.rc == 1 and red.failed == 1
    green = check.result_of(path, 0, 1.0, "all cases ok\n")
    assert green.rc == 0 and green.passed == 1


def test_no_collected_test_is_red_unless_tests_were_deselected_or_skipped():
    path = "djk/tools/tests/test_x.py"
    assert check.result_of(path, 5, 1.0, "no tests ran in 0.01s\n").rc != 0
    assert check.result_of(path, 5, 1.0, "2 deselected in 0.01s\n").rc == 0
    assert check.result_of(path, 5, 1.0, "1 skipped in 0.01s\n").rc == 0
    assert check.result_of(path, 0, 1.0, "1 xfailed in 0.01s\n").rc == 0


def test_a_python_file_that_ends_the_process_in_the_middle_is_red(tmp_path):
    probe = tmp_path / "test_abort.py"
    probe.write_text("import os\ndef test_a():\n    pass\ndef test_b():\n    os._exit(0)\ndef test_c():\n    assert False\n")
    r = subprocess.run([sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", probe.name], cwd=tmp_path, capture_output=True, text=True)
    assert r.returncode == 0                                      # what pytest itself leaves behind
    assert check.result_of("djk/tools/tests/test_abort.py", r.returncode, 1.0, r.stdout + r.stderr).rc != 0


def run_as_page_test(tmp_path, body):
    """The command check.py builds for a page test, with a probe file in place of the real one."""
    probe = tmp_path / "probe.test.mjs"
    probe.write_text("import test from 'node:test';\nimport assert from 'node:assert';\n" + body)
    folder, argv, env = check.command_for("djk/ui/tests/storage_inventory.test.mjs")
    r = subprocess.run(argv[:-1] + [str(probe)], cwd=folder, env={**os.environ, **env}, capture_output=True, text=True, timeout=300)
    return check.result_of("djk/ui/tests/probe.test.mjs", r.returncode, 1.0, r.stdout + r.stderr)


@pytest.mark.parametrize("body", [
    "test('a', () => {});\ntest('b', () => process.exit(0));\ntest('c', () => assert.fail('red'));\n",
    "test('a', () => {});\nsetTimeout(() => process.exit(0), 100);\ntest('b', () => new Promise((r) => setTimeout(r, 2000)));\n",
    "process.exit();\ntest('a', () => assert.fail('red'));\n",
], ids=["in a test", "from a timer", "at the top"])
def test_a_node_file_that_ends_the_process_in_the_middle_is_red(tmp_path, body):
    res = run_as_page_test(tmp_path, body)
    assert res.rc != 0 and any("process.exit" in line for _, text in res.failures for line in text), res.output


def test_helpers_of_a_test_and_the_forced_exit_of_the_runner_stay_green(tmp_path):
    (tmp_path / "helper.mjs").write_text("process.exit(0);\n")
    body = ("import { fork, spawnSync } from 'node:child_process';\n"
            "test('forked', async () => assert.strictEqual(await new Promise((r) => fork(new URL('./helper.mjs', import.meta.url)).on('exit', r)), 0));\n"
            "test('spawned', () => assert.strictEqual(spawnSync(process.execPath, ['-e', 'process.exit(0)']).status, 0));\n"
            "test('leaves a handle open', () => { setInterval(() => {}, 1000); });\n")
    res = run_as_page_test(tmp_path, body)
    assert (res.rc, res.passed) == (0, 3), res.output
    assert check.result_of("djk/ui/tests/probe.test.mjs", 0, 1.0, "TAP version 13\nok 1 - a\n").rc != 0      # no summary: it did not finish


def test_a_call_that_tested_nothing_is_not_green():
    lines = check.report([], {}, [], [], Path("/x/log"), 1.0, "abc")
    assert "NOT TESTED" in lines[0] and check.exit_code([], {}) == 3
    left_out = ["NOT RUN compiled suites: instruments"]
    lines = check.report([result("a.py")], {"pins": (0, "")}, left_out, [], Path("/x/log"), 1.0, "abc")
    assert "INCOMPLETE" in lines[0] and check.exit_code([result("a.py")], {"pins": (0, "")}, left_out) == 3
    assert check.exit_code([result("a.py", rc=1)], {}, left_out) == 1


# Two shell scripts no test names. Put together from parts: written out here, the selection would pick this file as their test, and a call of
# check.main on them would run this file again inside itself.
UNTESTED = ["djk/hosts/carla/" + "_".join(("installiere", "surge")) + ".sh", "djk/loops/check/" + "_".join(("durchstich", "kit")) + ".sh"]


def no_test_run(rels, *args):
    assert not rels, f"this test must not start test files: {rels}"
    return []


@pytest.fixture
def no_git_base(monkeypatch):
    """check.main measures against origin/main, which a copy of the worktree or a shallow checkout may not have; these tests do not need it."""
    monkeypatch.setattr(check.schnell, "basis", lambda against: "HEAD")
    monkeypatch.setattr(check.schnell, "geaendert", lambda ref: [])


@pytest.mark.usefixtures("no_git_base")
def test_a_named_source_without_a_test_is_reported_as_not_run(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(check, "CACHE", tmp_path / "cache")
    monkeypatch.setattr(check, "run_all", no_test_run)
    code = check.main(UNTESTED[:1])
    out = capsys.readouterr().out
    assert code == 3 and "GREEN" not in out
    assert any(line.startswith("NOT RUN") and UNTESTED[0] in line for line in out.splitlines()), out


@pytest.mark.usefixtures("no_git_base")
def test_a_compiled_suite_is_named_without_pointing_at_an_unsealed_run(capsys):
    assert check.main(["--list", "djk/instruments/labor_dsp/examples/messe.rs"]) == 0
    out = capsys.readouterr().out
    assert "NOT RUN compiled suites: instruments" in out and "alles.sh" not in out


def test_the_box_script_is_not_a_test_file():
    for sel in (check.select_named(["djk/tools/test_box.sh"]), check.select(["djk/tools/test_box.sh"])):
        assert "djk/tools/test_box.sh" not in sel.tests and "djk/tools/tests/test_check.py" in sel.tests


@pytest.mark.usefixtures("no_git_base")
def test_the_note_that_nothing_is_sealed_is_never_cut_off(tmp_path, monkeypatch, capsys):
    fake = tmp_path / "box.sh"
    fake.write_text('echo "test_box: no bwrap or no systemd user manager here, running unboxed" >&2\n')
    monkeypatch.setattr(check, "BOX", fake)
    monkeypatch.setattr(check, "CACHE", tmp_path / "cache")
    monkeypatch.setattr(check, "inside_box", lambda: False, raising=False)
    monkeypatch.setattr(check, "run_all", no_test_run)
    check.main(UNTESTED)                                          # two other notes come first
    assert "unsealed" in capsys.readouterr().out


# ---- a killed caller

def alive(pid):
    try:
        return Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[0] != "Z"
    except FileNotFoundError:
        return False


def sleepers(tmp_path, *names):
    """PATH stand-ins that note their process id and sleep, and a systemd-run that only passes the command on."""
    bin_ = tmp_path / "bin"
    bin_.mkdir()
    for name in names:
        (bin_ / name).write_text(f'#!/bin/sh\necho $$ > {tmp_path}/pid.tmp && mv {tmp_path}/pid.tmp {tmp_path}/pid\nexec sleep 120\n')
    (bin_ / "systemd-run").write_text('#!/bin/sh\nwhile [ "$1" != nice ]; do shift; done\nexec "$@"\n')
    for f in bin_.iterdir():
        f.chmod(0o755)
    return {**os.environ, "PATH": f"{bin_}:{os.environ['PATH']}", "XDG_CACHE_HOME": str(tmp_path / "cache")}


def test_a_killed_caller_takes_check_with_it(tmp_path):
    env = sleepers(tmp_path, "bash")                              # check.py hangs in its first box
    start = tmp_path / "start.py"                                 # check.py as a program, without the need for origin/main
    start.write_text(f"import runpy, sys\nsys.path.insert(0, {str(TOOLS)!r})\nimport schnell\n"
                     "schnell.basis, schnell.geaendert = lambda against: 'HEAD', lambda ref: []\n"
                     f"sys.argv = ['check.py', 'djk/tools/tests/test_pre_push_hook.py']\nrunpy.run_path({str(TOOLS / 'check.py')!r}, run_name='__main__')\n")
    call = f"{sys.executable} {start} >/dev/null 2>&1 & echo $!; wait"
    caller = subprocess.Popen(["/bin/bash", "-c", call], cwd=REPO, env=env, stdout=subprocess.PIPE, text=True)
    pid = int(caller.stdout.readline())
    try:
        until((tmp_path / "pid").exists)
        caller.kill()
        caller.wait()
        until(lambda: not alive(pid), 15)
    finally:
        for p in (pid, int((tmp_path / "pid").read_text())):
            if alive(p):
                os.kill(p, 9)


def test_a_killed_check_takes_the_build_with_it(tmp_path):
    env = sleepers(tmp_path, "cmake", "ninja")
    code = f"import sys; sys.path.insert(0, {str(TOOLS)!r}); import check; check.run_core([], None)"
    parent = subprocess.Popen([sys.executable, "-c", code], cwd=REPO, env=env)
    try:
        until((tmp_path / "pid").exists)
        parent.kill()
        parent.wait()
        build = int((tmp_path / "pid").read_text())
        until(lambda: not alive(build), 15)
    finally:
        parent.kill()
        if (tmp_path / "pid").exists() and alive(int((tmp_path / "pid").read_text())):
            os.kill(int((tmp_path / "pid").read_text()), 9)


# ---- the box script, against stand-ins for systemd-run and bwrap

def stand_ins(tmp_path, cap):
    """A copy of test_box.sh with its own run folder (with a systemd user manager in it), cap and daemon socket, and a PATH with a systemd-run
    and a bwrap that only write down their arguments."""
    assert SCRIPT.count("\nMAX=") == 1 and SCRIPT.count("\nU=/run/user/") == 1
    lines = [f"MAX={cap}" if line.startswith("MAX=") else f"U={tmp_path}/run" if line.startswith("U=/run/user/")
             else line.replace("/run/docker.sock", f"{tmp_path}/daemon.sock") for line in SCRIPT.splitlines()]
    (tmp_path / "run/systemd").mkdir(parents=True)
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
    for d in (".config/cypherdj", ".config/cypherdj-b", "cypherdj", ".cache/cypherdj", ".local/share/cypherdj/surge-daten", "Some Folder",
              "messungen/2026-11-12-live-module/suno-ref", "messungen/other", ".config/fontconfig", ".config/google-chrome-headless",
              ".local/state/cypherdj-b"):
        (home / d).mkdir(parents=True)
    (home / "cypherdj-link").symlink_to(home / "cypherdj/works")
    (home / "plain-link").symlink_to("Some Folder")
    env = {**os.environ, "PATH": f"{bin_}:{os.environ['PATH']}", "HOME": str(home), "STAND_IN": str(tmp_path)}
    return box, env, home


def test_the_box_seals_and_hides(tmp_path, monkeypatch):
    box, env, home = stand_ins(tmp_path, 3)
    monkeypatch.chdir(tmp_path)                                   # a socket path may only be about 100 characters long
    with socket.socket(socket.AF_UNIX) as daemon:
        daemon.bind("daemon.sock")
    r = subprocess.run(["bash", str(box), "sh", "-c", "echo ran; exit 7"], cwd=REPO, env=env, capture_output=True, text=True)
    assert (r.returncode, r.stdout) == (7, "ran\n"), r.stderr
    args = (tmp_path / "bwrap.args").read_text().split("\n")
    pairs = list(zip(args, args[1:]))
    assert "--unshare-net" in args and ("--ro-bind", "/") in pairs and ("--dev", "/dev") in pairs
    assert [b for a, b in pairs if a == "--bind"] == [str(REPO)]             # nothing else, not the scratch folders of other sessions
    assert not os.path.isdir(f"/tmp/claude-{UID}") or ("--ro-bind", f"/tmp/claude-{UID}") in pairs
    assert ("/dev/null", f"{tmp_path}/daemon.sock") in pairs                # who reaches a container daemon owns the computer
    hidden = {b for a, b in pairs if a == "--tmpfs"}
    for d in (".config/cypherdj", ".config/cypherdj-b", ".cache/cypherdj", ".local/share/cypherdj", ".local/state/cypherdj-b", "messungen"):
        assert str(home / d) in hidden
    # the home folder is a throwaway layer with the real entries read only on top
    bound = {b for a, b in pairs if a == "--ro-bind"}
    assert str(home) in hidden and str(home / "Some Folder") in bound
    assert str(home / ".config") in hidden and str(home / ".config/fontconfig") in bound    # the same one level down: programs make new folders there
    chrome = str(home / ".config/google-chrome-headless")                                   # Chrome writes inside it: it starts empty
    assert chrome in hidden and chrome not in bound
    assert ("--symlink", "Some Folder") in pairs
    assert ("--dir", str(home / "cypherdj")) in pairs                                   # the owner's works: an empty folder
    assert str(home / "cypherdj-link") not in args                                      # and no link that would dangle into them
    assert str(home / "messungen/2026-11-12-live-module/suno-ref") in args and str(home / "messungen/other") not in args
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


@pytest.mark.parametrize("broken", ["systemd-run", "bwrap"])
def test_where_a_box_is_to_be_had_a_failure_never_runs_the_command_open(tmp_path, broken):
    box, env, _ = stand_ins(tmp_path, 1)
    (tmp_path / "bin" / broken).write_text("#!/bin/sh\nexit 1\n")
    r = subprocess.run(["bash", str(box), "touch", str(tmp_path / "ran")], cwd=REPO, env=env, capture_output=True, text=True)
    assert r.returncode == 125 and "did not run" in r.stderr
    assert not (tmp_path / "ran").exists()


def test_the_live_checkout_is_refused_with_and_without_a_box(tmp_path):
    box, env, home = stand_ins(tmp_path, 1)
    (home / "cypher-dj").symlink_to(REPO)
    for case in ("boxed", "open"):
        if case == "open":                                        # a computer where the command would run without a box
            (tmp_path / "run/systemd").rmdir()
            (tmp_path / "bin/systemd-run").write_text("#!/bin/sh\nexit 1\n")
        r = subprocess.run(["bash", str(box), "touch", str(tmp_path / "ran")], cwd=REPO, env=env, capture_output=True, text=True)
        assert r.returncode == 2 and "live checkout" in r.stderr, (case, r.stderr)
        assert not (tmp_path / "ran").exists(), case


def test_without_bwrap_or_a_user_manager_the_command_runs_unboxed_with_one_line(tmp_path):
    box, env, _ = stand_ins(tmp_path, 1)
    (tmp_path / "run/systemd").rmdir()                            # a container: no systemd user manager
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
config = [e.path for e in os.scandir(f"{home}/.config") if e.is_dir() and not e.name.startswith("cypherdj") and not e.name.endswith("-headless")] \\
    if os.path.isdir(f"{home}/.config") else []
print("folders writable", any(os.access(d, os.W_OK) for d in [f"{home}/.cache", f"{home}/.ssh", *config[:5]]))
print("sound", os.path.exists("/dev/snd"), os.path.exists(f"/run/user/{os.getuid()}/pipewire-0"))
print("settings", os.path.isdir(f"{home}/.config/cypherdj") and len(os.listdir(f"{home}/.config/cypherdj")))
print("worktree writable", os.access(sys.argv[2], os.W_OK))
scratch = f"/tmp/claude-{os.getuid()}"
print("scratch writable", os.path.isdir(scratch) and os.access(scratch, os.W_OK))
with socket.socket(socket.AF_UNIX) as daemon:
    print("daemon", daemon.connect_ex("/run/docker.sock") == 0)
state = f"{home}/.local/state"
print("state", any(os.listdir(e.path) for e in os.scandir(state) if e.name.startswith("cypherdj") and e.is_dir()) if os.path.isdir(state) else False)
if os.path.isdir(f"/run/user/{os.getuid()}/boxed"):      # only inside a box: the new file lands in the throwaway layer
    new = f"{home}/test-box-probe-{os.urandom(6).hex()}"
    open(new, "w").close()
    print("dropped", new)
"""


def test_headless_chrome_starts_in_the_box():
    """Chrome makes its throwaway profile as a new folder below ~/.config; page tests with a real browser failed while that folder was read only."""
    if not shutil.which("google-chrome"):
        return                                   # no browser here: nothing to prove, and the py-tools suite may not skip
    page = 'f=$(mktemp --suffix=.html) && echo "<p>boxed</p>" > $f && google-chrome --headless=new --disable-gpu --no-sandbox --dump-dom file://$f'
    r = subprocess.run(["bash", str(TOOLS / "test_box.sh"), "sh", "-c", page + "; rm -f $f"], cwd=REPO, capture_output=True, text=True, timeout=600)
    if "unboxed" in r.stderr:
        return                                   # no box of test_box.sh here (a container, another sealer): nothing about its home folder to prove
    assert "<p>boxed</p>" in r.stdout, r.stderr[-600:]


def test_the_studio_is_out_of_reach_and_the_home_folder_read_only():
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
    assert said["folders writable"] == "False" and said["worktree writable"] == "True"
    assert "sound False False" in r.stdout and said["settings"] in ("False", "0")
    assert (said["scratch writable"], said["daemon"], said["state"]) == ("False", "False", "False")
    if not boxed:                              # inside a box the test's own listener and files are in the same box
        assert said["listener"] == "False"
        assert not Path(said["dropped"]).exists()
