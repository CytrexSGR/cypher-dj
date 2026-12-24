"""studio_cpus_snapshot.py: thread classes and counts over an invented /proc tree (no real machine needed)."""
import re
import subprocess
import sys
from pathlib import Path

HIER = Path(__file__).resolve().parent
SKRIPT = HIER.parent / "studio_cpus_snapshot.py"
sys.path.insert(0, str(HIER.parent))
import studio_cpus_snapshot as snap  # noqa: E402

STUDIO = {0, 1, 2, 3, 8, 9, 10, 11}
STUDIO_ARG = "0-3 8-11"
USER = "/user.slice/user-1000.slice"
SESSION = f"{USER}/user@1000.service/session.slice"


def thread(proc, pid, tid, comm, cgroup, allowed, cpu, flags=0x400000):
    """Write one thread of an invented /proc. The process files are written once per pid."""
    p = Path(proc) / str(pid)
    t = p / "task" / str(tid)
    t.mkdir(parents=True, exist_ok=True)
    (p / "cgroup").write_text(f"0::{cgroup}\n")
    (p / "stat").write_text(f"{pid} ({comm}) S 1 1 1 0 -1 {flags} " + "0 " * 29 + f"{cpu} 0 0 0 0 0 0 0 0 0 0 0 0 0\n")
    (t / "stat").write_text(f"{tid} ({comm}) S 1 1 1 0 -1 {flags} " + "0 " * 29 + f"{cpu} 0 0 0 0 0 0 0 0 0 0 0 0 0\n")
    (t / "status").write_text(f"Name:\t{comm}\nCpus_allowed_list:\t{allowed}\n")


def cli(proc, *extra):
    return subprocess.run(
        [sys.executable, str(SKRIPT), "--proc", str(proc), "--studio-cpus", STUDIO_ARG, "--duration", "0", *extra],
        capture_output=True, text=True)


def summary(proc):
    return snap.summarise([snap.scan_once(Path(proc), STUDIO)], STUDIO, 20)


def test_desktop_thread_with_wide_mask_is_foreign(tmp_path):
    thread(tmp_path, 100, 100, "kwin_x11", f"{SESSION}/plasma-kwin_x11.service", "0-15", 5)
    s = summary(tmp_path)
    assert s["foreign_mask"] == 1 and s["foreign_ran"] == 0
    assert snap.main(["--proc", str(tmp_path), "--studio-cpus", STUDIO_ARG, "--duration", "0"]) == 1


def test_restricted_desktop_is_clean(tmp_path):
    thread(tmp_path, 100, 100, "kwin_x11", f"{SESSION}/plasma-kwin_x11.service", "4-7,12-15", 5)
    s = summary(tmp_path)
    assert s["foreign_mask"] == 0 and s["foreign_ran"] == 0
    assert snap.main(["--proc", str(tmp_path), "--studio-cpus", STUDIO_ARG, "--duration", "0"]) == 0


def test_studio_and_kernel_do_not_count(tmp_path):
    thread(tmp_path, 200, 200, "cypherdj-kern", f"{SESSION}/cypherdj.slice/cypherdj-kern.service", "0-3,8-11", 0)
    thread(tmp_path, 2, 2, "kworker/2:1", "/", "0-15", 2, flags=0x00208040)
    assert snap.main(["--proc", str(tmp_path), "--studio-cpus", STUDIO_ARG, "--duration", "0"]) == 0
    s = summary(tmp_path)
    assert s["kernel_ran"] == 1
    assert s["foreign_mask"] == 0 and s["foreign_ran"] == 0


def test_exception_classes_are_named(tmp_path):
    thread(tmp_path, 1, 1, "systemd", "/init.scope", "0-15", 1)
    thread(tmp_path, 300, 300, "systemd", f"{USER}/user@1000.service/init.scope", "0-15", 3)
    thread(tmp_path, 400, 400, "sshd", f"{USER}/session-3.scope", "0-15", 8)
    s = summary(tmp_path)
    assert s["pid1_ran"] == 1 and s["user_manager_ran"] == 1 and s["sshd_ran"] == 1
    assert {"pid1", "user_manager", "sshd"} <= set(s["classes"])
    assert s["foreign_mask"] == 0 and s["foreign_ran"] == 0
    assert snap.main(["--proc", str(tmp_path), "--studio-cpus", STUDIO_ARG, "--duration", "0"]) == 0


def test_pipewire_in_session_slice_is_audio_server(tmp_path):
    thread(tmp_path, 500, 500, "pipewire", f"{SESSION}/pipewire.service", "0-15", 0)
    s = summary(tmp_path)
    assert s["audio_server_ran"] == 1 and s["foreign_mask"] == 0
    assert snap.main(["--proc", str(tmp_path), "--studio-cpus", STUDIO_ARG, "--duration", "0"]) == 0


def test_thread_appearing_later_is_caught(tmp_path):
    s1 = snap.scan_once(tmp_path, STUDIO)
    thread(tmp_path, 100, 100, "late", f"{SESSION}/late.service", "0-15", 5)
    s2 = snap.scan_once(tmp_path, STUDIO)
    assert snap.summarise([s1, s2], STUDIO, 20)["foreign_mask"] == 1


def test_comm_with_parentheses(tmp_path):
    thread(tmp_path, 100, 100, "a) b (c", f"{SESSION}/odd.service", "4-7", 9)
    rows = snap.scan_once(tmp_path, STUDIO)
    assert len(rows) == 1 and rows[0]["ran"] is True and rows[0]["comm"] == "a) b (c"


def test_vanished_thread_is_skipped(tmp_path):
    thread(tmp_path, 100, 100, "kwin_x11", f"{SESSION}/plasma-kwin_x11.service", "0-15", 5)
    (tmp_path / "100" / "task" / "101").mkdir()
    (tmp_path / "999").mkdir()
    s = summary(tmp_path)
    assert s["foreign_mask"] == 1


def test_summary_line_format(tmp_path):
    thread(tmp_path, 100, 100, "kwin_x11", f"{SESSION}/plasma-kwin_x11.service", "0-15", 5)
    r = cli(tmp_path)
    last = r.stdout.rstrip("\n").splitlines()[-1]
    assert re.match(r"^samples=1 studio_cpus=0-3,8-11 foreign_mask=\d+ foreign_ran=\d+ kernel_ran=\d+ pid1_ran=\d+ "
                    r"user_manager_ran=\d+ sshd_ran=\d+ audio_server_ran=\d+$", last), last


def test_bad_list_is_usage_error(tmp_path):
    r = subprocess.run([sys.executable, str(SKRIPT), "--proc", str(tmp_path), "--studio-cpus", "x", "--duration", "0"],
                       capture_output=True, text=True)
    assert r.returncode == 2 and "Traceback" not in r.stderr
    r = subprocess.run([sys.executable, str(SKRIPT), "--proc", str(tmp_path), "--studio-cpus", STUDIO_ARG,
                        "--duration", "-1"], capture_output=True, text=True)
    assert r.returncode == 2 and "Traceback" not in r.stderr
    r = subprocess.run([sys.executable, str(SKRIPT), "--proc", str(tmp_path), "--studio-cpus", STUDIO_ARG,
                        "--interval", "0", "--duration", "0"], capture_output=True, text=True)
    assert r.returncode == 2 and "Traceback" not in r.stderr


def test_json_output(tmp_path):
    thread(tmp_path, 100, 100, "kwin_x11", f"{SESSION}/plasma-kwin_x11.service", "0-15", 5)
    r = cli(tmp_path, "--json")
    import json
    d = json.loads(r.stdout)
    assert d["foreign_mask"] == 1 and "classes" in d and "top" in d and d["samples"] == 1
