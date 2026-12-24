"""flaky_tasks.py: the rule "3 flaky runs in 14 days open a task" (dry run by default)."""
import os
import re
import stat
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
CI = REPO / "djk" / "tools" / "ci"
sys.path.insert(0, str(CI))
import flaky_ranking as fr  # noqa: E402
import flaky_tasks as ft  # noqa: E402

NOW = datetime(2026, 12, 20, 12, 0, 0, tzinfo=timezone.utc)
STAMP = "%Y-%m-%dT%H:%M:%SZ"


def zeile(stamp, run, suite, test):
    return f"{stamp.strftime(STAMP)} {run}\t{suite}\t{test}\n"


def history(*specs):
    """specs: (days_before_now, run, suite, test)"""
    entries, skipped = fr.parse([zeile(NOW - timedelta(days=d), r, s, t) for d, r, s, t in specs])
    assert skipped == 0
    return entries


def stub(tmp_path, body, name="board"):
    p = tmp_path / name
    p.write_text("#!/usr/bin/env bash\n" + body + "\n")
    p.chmod(p.stat().st_mode | stat.S_IXUSR)
    return p


def run_cli(tmp_path, hist_lines, flaky_lines, env_extra=None, *args):
    hist = tmp_path / "flaky-verlauf.txt"
    hist.write_text("".join(hist_lines))
    flaky = tmp_path / "flaky.txt"
    flaky.write_text("".join(flaky_lines))
    out = tmp_path / "flaky-rule.txt"
    env = dict(os.environ)
    env.pop("FLAKY_TASK_COMMAND", None)
    env.update(env_extra or {})
    r = subprocess.run([sys.executable, str(CI / "flaky_tasks.py"), str(hist), str(flaky), "--out", str(out), *args],
                       capture_output=True, text=True, env=env)
    return r, out


def recent(n, suite, test, start=0):
    now = datetime.now(timezone.utc)
    return [zeile(now - timedelta(hours=start + i + 1), f"{800 + start + i}-quick", suite, test) for i in range(n)]


def test_a_test_in_this_run_with_three_runs_in_14_days_is_due():
    h = history((3, "1-quick", "core", "test_a"), (2, "2-quick", "core", "test_a"), (0, "3-quick", "core", "test_a"))
    due = ft.due(h, [("core", "test_a")], NOW)
    assert [(o.suite, o.test, o.count) for o in due] == [("core", "test_a", 3)]


def test_a_test_with_three_old_runs_but_not_in_this_run_is_not_due():
    h = history((5, "1-quick", "core", "test_a"), (4, "2-quick", "core", "test_a"), (3, "3-quick", "core", "test_a"),
                (0, "4-quick", "core", "test_b"))
    assert ft.due(h, [("core", "test_b")], NOW) == []


def test_a_test_with_two_runs_is_not_due():
    h = history((2, "1-quick", "core", "test_a"), (0, "2-quick", "core", "test_a"))
    assert ft.due(h, [("core", "test_a")], NOW) == []


def test_a_shard_letter_in_this_run_matches_the_normalised_history():
    h = history((3, "1-quick", "ui-seriell-j", "slip"), (2, "2-quick", "ui-seriell-h", "slip"), (0, "3-quick", "ui-seriell-k", "slip"))
    due = ft.due(h, [("ui-seriell-k", "slip")], NOW)
    assert [(o.suite, o.count) for o in due] == [("ui-seriell", 3)]


def test_dry_run_writes_would_open_with_title_and_key_and_calls_nothing(tmp_path):
    marker = tmp_path / "called"
    s = stub(tmp_path, f"touch '{marker}'")
    r, out = run_cli(tmp_path, recent(3, "core-ruhig", "test_x"), ["core-ruhig\ttest_x\n"], {"FLAKY_TASK_COMMAND": str(s)})
    assert r.returncode == 0
    text = out.read_text()
    m = re.search(r"^would open: Flaky test: core-ruhig test_x \(3 runs in 14 days\) key=(flaky:core-ruhig:[0-9a-f]{12})$", text, re.M)
    assert m, text
    assert not marker.exists()


def test_open_calls_the_command_with_assignee_claude_and_the_key_never_triage(tmp_path):
    argv_file, body_file = tmp_path / "argv", tmp_path / "body"
    s = stub(tmp_path, f"printf '%s\\n' \"$@\" > '{argv_file}'; cat > '{body_file}'")
    r, out = run_cli(tmp_path, recent(3, "core-ruhig", "test_x"), ["core-ruhig\ttest_x\n"], {"FLAKY_TASK_COMMAND": str(s)}, "--open")
    assert r.returncode == 0
    argv = argv_file.read_text().splitlines()
    assert argv[:1] == ["create"]
    assert argv[argv.index("--assignee") + 1] == "claude"
    key = argv[argv.index("--idempotency-key") + 1]
    assert key.startswith("flaky:core-ruhig:")
    assert argv[argv.index("--body-file") + 1] == "-"
    assert argv[-1] == "Flaky test: core-ruhig test_x (3 runs in 14 days)"
    assert "--triage" not in argv
    assert "800-quick" in body_file.read_text()
    assert re.search(r"^opened: Flaky test: core-ruhig test_x \(3 runs in 14 days\) key=" + re.escape(key) + "$", out.read_text(), re.M)


def test_a_failing_board_writes_task_not_opened_and_exits_0(tmp_path):
    s = stub(tmp_path, "cat > /dev/null; exit 255")
    r, out = run_cli(tmp_path, recent(3, "core", "test_x"), ["core\ttest_x\n"], {"FLAKY_TASK_COMMAND": str(s)}, "--open")
    assert r.returncode == 0
    assert "task not opened: exit 255" in out.read_text()


def test_a_missing_command_writes_task_not_opened_and_exits_0(tmp_path):
    r, out = run_cli(tmp_path, recent(3, "core", "test_x"), ["core\ttest_x\n"], {"FLAKY_TASK_COMMAND": "/nonexistent/aufgaben"}, "--open")
    assert r.returncode == 0
    assert "task not opened: command not found" in out.read_text()


def test_nothing_due_says_so_and_unreadable_input_is_a_rule_error_with_exit_0(tmp_path):
    r, out = run_cli(tmp_path, recent(2, "core", "test_x"), ["core\ttest_x\n"])
    assert r.returncode == 0
    assert out.read_text().strip() == "no test reached the rule"
    r = subprocess.run([sys.executable, str(CI / "flaky_tasks.py"), str(tmp_path / "missing"), str(tmp_path / "flaky.txt"),
                        "--out", str(out)], capture_output=True, text=True)
    assert r.returncode == 0
    assert out.read_text().startswith("rule error: ")


def test_the_key_is_stable_and_ascii():
    h = history((1, "1-quick", "core", "test_\u00e4"), (0, "2-quick", "core", "test_\u00e4"))
    o = fr.rank(h, NOW)[0]
    assert ft.task_key(o) == ft.task_key(o)
    assert re.match(r"^flaky:[a-z0-9_-]+:[0-9a-f]{12}$", ft.task_key(o))


def test_sichere_ergebnis_leaves_flaky_rule_txt_in_the_kept_folder(tmp_path):
    run, store = tmp_path / "run", tmp_path / "store"
    run.mkdir()
    store.mkdir()
    (run / "SUMMARY.md").write_text("Result: GREEN\n")
    (run / "flaky.txt").write_text("core-ruhig\ttest_x\n")
    (store / "flaky-verlauf.txt").write_text("".join(recent(2, "core-ruhig", "test_x")))
    env = dict(os.environ, CI_ERGEBNISSE=str(store))
    env.pop("CI_FLAKY_TASKS_OPEN", None)
    r = subprocess.run(["bash", str(CI / "sichere_ergebnis.sh"), str(run), "900-quick"], capture_output=True, text=True, env=env)
    assert r.returncode == 0, r.stderr
    rule = store / "900-quick" / "flaky-rule.txt"
    assert "would open: Flaky test: core-ruhig test_x (3 runs in 14 days)" in rule.read_text()
