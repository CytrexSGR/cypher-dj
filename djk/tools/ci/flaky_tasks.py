#!/usr/bin/env python3
"""The flaky rule: a test that flaked in this run and in 3 or more distinct runs of the last 14 days is reported as a task.

Usage: flaky_tasks.py HISTORY RUN_FLAKY_TXT --out FILE [--open]
HISTORY is flaky-verlauf.txt (see flaky_ranking.py), RUN_FLAKY_TXT the flaky.txt of the run (lines "suite<TAB>test").
Only a test that is in this run's flaky.txt is considered, so the first activation does not flood the board with every
old offender. FILE (sichere_ergebnis.sh: <run name>/flaky-rule.txt) gets one line per due test:
  "would open: <title> key=<key>"   dry run (default)
  "opened: <title> key=<key>"       with --open (sichere_ergebnis.sh: CI_FLAKY_TASKS_OPEN=1) when the board command exited 0
  "task not opened: <reason>"       with --open when the command failed (exit <n>, timeout, command not found)
  "no test reached the rule"        nothing due; "rule error: <message>" when the input was unreadable.
The board command is FLAKY_TASK_COMMAND (default "aufgaben"). The key (flaky:<suite>:<hash of the test name>) is the idempotency
key, so a second --open for the same test creates no second card. The rule never fails a job: the exit code is always 0.
"""
import argparse
import hashlib
import os
import shlex
import subprocess
import sys
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from flaky_ranking import STAMP, normalise_suite, parse, rank  # noqa: E402

DOC = "docs/superpowers/plans/2026-12-20-foundation-flaky-offenders.md"


def due(history: list, this_run: list, until: datetime, min_runs: int = 3, days: int = 14) -> list:
    wanted = {(normalise_suite(s), t) for s, t in this_run}
    return [o for o in rank(history, until, days) if (o.suite, o.test) in wanted and o.count >= min_runs]


def task_key(o) -> str:
    return "flaky:" + o.suite + ":" + hashlib.sha1(o.test.encode()).hexdigest()[:12]


def task_title(o) -> str:
    return f"Flaky test: {o.suite} {o.test[:120]} ({o.count} runs in 14 days)"


def task_body(o) -> str:
    return (f"Test: {o.suite} / {o.test}\nRuns in the last 14 days ({o.count}): {', '.join(o.runs)}\n"
            f"First: {o.first.strftime(STAMP)}\nLast: {o.last.strftime(STAMP)}\n"
            f"Decide by the F4 cause classes ({DOC}).\n")


def read_run_flaky(path: str) -> list:
    out = []
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            parts = line.rstrip("\r\n").split("\t", 1)
            if len(parts) == 2 and parts[0].strip() and parts[1].strip():
                out.append((parts[0].strip(), parts[1].strip()))
    return out


def open_task(o) -> str:
    cmd = shlex.split(os.environ.get("FLAKY_TASK_COMMAND", "aufgaben")) + [
        "create", "--assignee", "claude", "--idempotency-key", task_key(o), "--body-file", "-", task_title(o)]
    try:
        r = subprocess.run(cmd, input=task_body(o), text=True, capture_output=True, timeout=30)
    except subprocess.TimeoutExpired:
        return "task not opened: timeout"
    except FileNotFoundError:
        return "task not opened: command not found"
    except OSError as e:
        return f"task not opened: {e.strerror or e}"
    if r.returncode != 0:
        return f"task not opened: exit {r.returncode}"
    return f"opened: {task_title(o)} key={task_key(o)}"


def run(history: str, run_flaky: str, do_open: bool) -> list:
    with open(history, encoding="utf-8", errors="replace") as f:
        entries, _ = parse(f)
    offenders = due(entries, read_run_flaky(run_flaky), datetime.now(timezone.utc))
    if not offenders:
        return ["no test reached the rule"]
    if do_open:
        return [open_task(o) for o in offenders]
    return [f"would open: {task_title(o)} key={task_key(o)}" for o in offenders]


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("history")
    ap.add_argument("run_flaky")
    ap.add_argument("--out", required=True)
    ap.add_argument("--open", action="store_true", dest="do_open")
    a = ap.parse_args(argv)
    try:
        lines = run(a.history, a.run_flaky, a.do_open)
    except Exception as e:  # the rule never fails a job
        lines = [f"rule error: {e}"]
    try:
        with open(a.out, "w", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
    except OSError as e:
        print(f"rule error: {e}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
