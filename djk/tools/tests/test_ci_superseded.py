"""The quick job of the workflow skips a superseded run at its start and once more before its pool (no preemption, no marker)."""
import re
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[3]
CHECK = "steps.sup.outputs.superseded != '1'"


def jobs_and_steps(text):
    """{job: [step text]} of a workflow file, by indentation (the gate container has no PyYAML): a job is a line `  <name>:`,
    a step starts with `      - `."""
    jobs, job, steps = {}, None, None
    for line in text.splitlines():
        m = re.match(r"^  ([A-Za-z0-9_-]+):\s*$", line)
        if m:
            job = m.group(1)
            steps = jobs.setdefault(job, [])
            continue
        if job is None:
            continue
        if line.startswith("      - "):
            steps.append(line + "\n")
        elif steps and (line.startswith("        ") or not line.strip()):
            steps[-1] += line + "\n"
    return jobs


def load_jobs():
    ci = sorted(REPO.glob(".*/workflows/ci.yml"))   # the forge folder by pattern: its name is kept out of the public export
    if not ci:
        pytest.skip("no CI workflow in this tree (public export)")
    return jobs_and_steps(ci[0].read_text())


def first_line(step):
    return step.splitlines()[0]


def test_quick_checks_right_after_the_checkout():
    steps = load_jobs()["quick"]
    assert first_line(steps[0]).lstrip().startswith("- name: Checkout")
    assert "id: sup" in steps[1] and "djk/tools/ci/superseded.sh" in steps[1]


def test_every_later_quick_step_respects_the_check():
    steps = load_jobs()["quick"]
    for step in steps[2:]:
        assert CHECK in step, first_line(step)
        if "Quiet stage" in first_line(step) or "Summary" in first_line(step):
            assert "always()" in step, first_line(step)


def test_the_check_skips_only_push_events():
    step = load_jobs()["quick"][1]
    cond = step.index('github.event_name }}" = push')
    assert "rm -f .ci-ergebnis/superseded" in step
    assert step.index("rm -f .ci-ergebnis/superseded") < cond


def test_the_pool_step_checks_again_before_the_pool():
    step = next(s for s in load_jobs()["quick"] if "--ohne-ruhig" in s)
    order = ["rm -f .ci-ergebnis/pool.rc", "superseded.sh", ".ci-ergebnis/superseded", "djk/tools/alles.sh $A --ohne-ruhig"]
    pos = [step.index(part) for part in order]
    assert pos == sorted(pos) and len(set(pos)) == len(pos)


def test_a_superseded_run_writes_no_marker():
    step = next(s for s in load_jobs()["quick"] if "Summary" in first_line(s))
    assert step.index(".ci-ergebnis/superseded") < step.index("sichere_ergebnis.sh")


def test_no_other_job_has_the_check():
    for job, steps in load_jobs().items():
        if job == "quick":
            continue
        for step in steps:
            assert "superseded" not in step, (job, first_line(step))
