"""The full-run job in the CI workflow: schedule, stage order, the marker rules, the reader step in the full job, and the slow stage never writing a red marker."""
import os
import re
import shlex
import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_ruhig_pakete import _jobs_und_schritte  # noqa: E402

SICHERE = REPO / "djk" / "tools" / "ci" / "sichere_ergebnis.sh"


def _ci():
    ci = sorted(REPO.glob(".*/workflows/ci.yml"))   # the workflow folder by pattern: its name is kept out of the public export
    if not ci:
        pytest.skip("no CI workflow in this tree (public export)")
    return ci[0].read_text()


def _on_block(text):
    lines = text.splitlines()
    start = next(i for i, z in enumerate(lines) if z.startswith("on:"))
    end = next(i for i, z in enumerate(lines) if z.startswith("jobs:"))
    return "\n".join(lines[start:end])


def _job_header(text, job):
    """The lines of a job between its `  <job>:` line and its `    steps:` line."""
    lines = text.splitlines()
    start = next(i for i, z in enumerate(lines) if z == f"  {job}:")
    end = next(i for i in range(start, len(lines)) if lines[i].strip() == "steps:")
    return "\n".join(lines[start:end])


def test_full_run_job_runs_on_schedule_and_dispatch():
    text = _ci()
    jobs = _jobs_und_schritte(text)
    assert "full-run" in jobs and "nightly" not in jobs
    head = _job_header(text, "full-run")
    assert re.search(r"^    if: github\.event_name == 'workflow_dispatch' \|\| github\.event_name == 'schedule'$", head, re.M)
    assert int(re.search(r"timeout-minutes: (\d+)", head).group(1)) >= 150
    on = _on_block(text)
    assert re.search(r"^  schedule:\s*$", on, re.M)
    assert len(re.findall(r"^    - cron: '(\S+ \S+ \S+ \S+ \S+)'\s*$", on, re.M)) == 1
    for trigger in ("push:", "pull_request:", "workflow_dispatch:"):
        assert re.search(rf"^  {trigger}\s*$", on, re.M), trigger
    assert "2026-12-20" in on


def _summary(steps):
    """The Summary step (the runner slot is released in a step after it)."""
    return next(s for s in steps if s.lstrip().startswith("- name: Summary"))


def test_full_run_stages_in_order():
    steps = _jobs_und_schritte(_ci())["full-run"]

    def find(*needles, after=-1, without=()):
        for i, s in enumerate(steps):
            if i > after and all(n in s for n in needles) and not any(w in s for w in without):
                return i
        raise AssertionError(f"no step after {after} with {needles}")

    pins = find("pins_follow_up.sh --pruefen", ".ci-stages/pins.rc")
    gate = find("alles.sh --ohne-ruhig", ".ci-stages/gate.rc", after=pins, without=("--betroffen",))
    quiet = find("ruhig_pakete.sh", "always()", "RUHIG_PAKETE: 2", ".ci-stages/quiet.rc", after=gate, without=("--betroffen",))
    slow = find("--langsam", ".ci-ergebnis-slow", "always()", ".ci-stages/slow.rc", after=quiet)
    assert pins < gate < quiet < slow
    last = _summary(steps)
    assert ".ci-stages/sieve.rc" in last and "full_run_report.py write" in last
    assert steps.index(last) > slow
    assert "runner-slot\" release" in steps[-1] and "always()" in steps[-1]


def test_scheduled_run_skips_a_commit_with_a_marker():
    steps = _jobs_und_schritte(_ci())["full-run"]
    first = steps[0]
    assert "id: co" in first and "schedule" in first and "cypherdj-ci/full-run/" in first and "skip=1" in first
    for s in steps[1:]:
        assert "steps.co.outputs.skip != '1'" in s, s.splitlines()[0]


def test_slow_stage_never_writes_a_marker():
    last = _summary(_jobs_und_schritte(_ci())["full-run"])
    lines = [z for z in last.splitlines() if "sichere_ergebnis.sh .ci-ergebnis-slow" in z]
    assert len(lines) == 1
    args = shlex.split(lines[0].split("sichere_ergebnis.sh", 1)[1])   # a quoted expression is one argument
    assert len(args) == 2, args


def test_gate_marker_only_with_green_pins_and_sieve():
    last = _summary(_jobs_und_schritte(_ci())["full-run"])
    assert "pins.rc" in last
    lines = [z for z in last.splitlines() if "sichere_ergebnis.sh .ci-ergebnis " in z]
    assert len(lines) == 1 and '${SHA:+"$SHA"}' in lines[0]


def test_full_job_prints_last_full_run_on_every_push():
    steps = _jobs_und_schritte(_ci())["full"]
    i = next(k for k, s in enumerate(steps) if "id: plan" in s)
    reader = steps[i + 1]
    assert "full_run_report.py last" in reader
    assert "always()" in reader and "steps.plan.outputs.schon" not in reader


def test_red_slow_folder_without_sha_leaves_no_red_marker(tmp_path):
    slow = tmp_path / "slow"
    slow.mkdir()
    (slow / "SUMMARY.md").write_text(
        "# Test run summary\n\n## Failing tests (gate)\n\n### core-langsam\n- warp_fuzz\n\nResult: RED, failures outside quarantine\n")
    rot = tmp_path / "rot"
    env = {**os.environ, "CI_GRUEN": str(tmp_path / "gruen"), "CI_ROT": str(rot), "CI_ERGEBNISSE": str(tmp_path / "kopie")}
    r = subprocess.run(["bash", str(SICHERE), str(slow), "9-full-run-slow"], capture_output=True, text=True, env=env)
    assert r.returncode == 0, r.stderr
    assert not rot.exists() or not list(rot.iterdir())
    sha = "b" * 40
    r = subprocess.run(["bash", str(SICHERE), str(slow), "9-full-run-slow", sha], capture_output=True, text=True, env=env)
    assert r.returncode == 0, r.stderr
    assert (rot / sha).exists()


def test_every_laptop_job_holds_the_runner_slot():
    """One heavy job at a time on the laptop (2026-12-21): every job takes the slot before its runner health step and releases it last."""
    wf = sorted(REPO.glob(".*/workflows/*.yml"))   # by pattern, like _ci()
    if not wf:
        pytest.skip("no workflows in this tree (public export)")
    seen = 0
    for f in wf:
        text = f.read_text()
        if "runs-on: cdj-laptop" not in text:
            continue
        for job, steps in _jobs_und_schritte(text.split("\njobs:\n", 1)[1]).items():
            seen += 1
            take = [i for i, s in enumerate(steps) if '/.local/bin/runner-slot" take "cypher-dj-${{ github.run_number }}-${{ github.job }}"' in s]
            health = [i for i, s in enumerate(steps) if "- name: Runner health" in s]
            assert take and health and take[0] < health[0], f"{f.name}:{job}: take the slot before the runner health step"
            assert '/.local/bin/runner-slot" release "cypher-dj-${{ github.run_number }}-${{ github.job }}"' in steps[-1], f"{f.name}:{job}: release last"
            assert "always()" in steps[-1], f"{f.name}:{job}: the release runs always()"
    assert seen >= 4
