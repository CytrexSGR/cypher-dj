"""load_sampler.sh: the per-job load sampler of the CI jobs (rows in load.tsv, own session, ends by itself)."""
import os
import re
import shutil
import subprocess
import time
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[3]
SCRIPT = REPO / "djk" / "tools" / "ci" / "load_sampler.sh"
HEADER = "epoch\tload1\tbusy_0_15\tbusy_16_31\tmax_mhz"


def env(**extra):
    e = dict(os.environ, LOAD_SAMPLER_S="0.2")
    e.update(extra)
    return e


def start(d, **extra):
    return subprocess.run(["bash", str(SCRIPT), "start", str(d)], env=env(**extra), capture_output=True, text=True, timeout=20)


def stop(d, **extra):
    return subprocess.run(["bash", str(SCRIPT), "stop", str(d)], env=env(**extra), capture_output=True, text=True, timeout=20)


def pid_of(d):
    f = Path(d) / "load_sampler.pid"
    for _ in range(50):
        if f.exists() and f.read_text().strip():
            return int(f.read_text().strip())
        time.sleep(0.1)
    return None


def alive(pid):
    """A process that is gone or a zombie is not alive."""
    try:
        stat = Path(f"/proc/{pid}/stat").read_text()
    except OSError:
        return False
    return stat.rsplit(")", 1)[1].split()[0] != "Z"


def wait_gone(pid, seconds):
    end = time.time() + seconds
    while time.time() < end:
        if not alive(pid):
            return True
        time.sleep(0.1)
    return not alive(pid)


def rows(d):
    f = Path(d) / "load.tsv"
    return f.read_text().splitlines() if f.exists() else []


def test_start_writes_header_and_rows_then_stop_ends_it(tmp_path):
    d = tmp_path / "out"
    try:
        assert start(d).returncode == 0
        pid = pid_of(d)
        assert pid is not None and alive(pid)
        time.sleep(1.5)
        lines = rows(d)
        assert lines[0] == HEADER
        assert len(lines) >= 4        # the header and at least three rows
        assert stop(d).returncode == 0
        assert wait_gone(pid, 3)
        assert not (d / "load_sampler.pid").exists()
    finally:
        stop(d)


def test_the_sampler_survives_the_shell_that_started_it(tmp_path):
    d = tmp_path / "out"
    try:
        r = subprocess.run(["bash", "-c", f"bash '{SCRIPT}' start '{d}'"], env=env(), capture_output=True, text=True, timeout=20)
        assert r.returncode == 0
        time.sleep(0.5)
        n1 = len(rows(d))
        time.sleep(1.0)
        assert len(rows(d)) > n1
    finally:
        stop(d)


def test_the_sampler_runs_in_its_own_session(tmp_path):
    d = tmp_path / "out"
    try:
        start(d)
        pid = pid_of(d)
        assert pid is not None
        assert os.getsid(pid) != os.getsid(0)
    finally:
        stop(d)


def test_stop_without_start_exits_0(tmp_path):
    d = tmp_path / "never-started"
    assert stop(d).returncode == 0
    d.mkdir()
    assert stop(d).returncode == 0


def test_the_loop_ends_after_max_seconds(tmp_path):
    d = tmp_path / "out"
    try:
        start(d, LOAD_SAMPLER_MAX_S="1")
        pid = pid_of(d)
        assert pid is not None
        assert wait_gone(pid, 4)
        assert not (d / "load_sampler.pid").exists()
    finally:
        stop(d)


def test_the_loop_ends_when_its_folder_is_removed(tmp_path):
    d = tmp_path / "out"
    try:
        start(d)
        pid = pid_of(d)
        assert pid is not None
        time.sleep(0.5)
        shutil.rmtree(d)
        assert wait_gone(pid, 3)
        assert not d.exists()         # the loop did not recreate it
    finally:
        stop(d)


def test_a_second_start_ends_the_first_loop(tmp_path):
    d = tmp_path / "out"
    try:
        start(d)
        first = pid_of(d)
        assert first is not None
        start(d)
        second = pid_of(d)
        assert second is not None and second != first
        assert wait_gone(first, 3)
        assert alive(second)
    finally:
        stop(d)


def test_busy_columns_are_numbers_between_0_and_100(tmp_path):
    d = tmp_path / "out"
    try:
        start(d)
        time.sleep(1.2)
        lines = rows(d)
        assert len(lines) >= 3
        for line in lines[1:]:
            f = line.split("\t")
            assert len(f) == 5, line
            assert re.fullmatch(r"\d+", f[0])
            assert float(f[1]) >= 0
            assert 0 <= float(f[2]) <= 100 and 0 <= float(f[3]) <= 100
            assert float(f[4]) >= 0
    finally:
        stop(d)


def _jobs_und_schritte(text):
    """{job: [step text]} of a workflow file, by indentation (the gate container has no PyYAML): a job is a line `  <name>:`,
    a step starts with `      - `."""
    jobs, job, schritte = {}, None, None
    for zeile in text.splitlines():
        m = re.match(r"^  ([A-Za-z0-9_-]+):\s*$", zeile)
        if m:
            job = m.group(1)
            schritte = jobs.setdefault(job, [])
            continue
        if job is None:
            continue
        if zeile.startswith("      - "):
            schritte.append(zeile + "\n")
        elif schritte and (zeile.startswith("        ") or not zeile.strip()):
            schritte[-1] += zeile + "\n"
    return jobs


def _name(step):
    m = re.search(r"^\s*(?:- )?name:\s*(.*)$", step, re.M)
    return m.group(1).strip() if m else ""


def _run_lines(step):
    """The command lines of the step's `run: |` block, comment lines and blank lines dropped; a one-line `run: x` gives [x]."""
    lines = step.splitlines()
    for i, z in enumerate(lines):
        m = re.match(r"^        run:\s*(.*)$", z)
        if not m:
            continue
        if m.group(1).strip() not in ("|", ">"):
            return [m.group(1).strip()]
        block = []
        for b in lines[i + 1:]:
            if b.strip() and not b.startswith("          "):
                break
            if b.strip() and not b.strip().startswith("#"):
                block.append(b.strip())
        return block
    return []


def test_every_job_with_prepare_and_summary_starts_and_stops_the_sampler():
    ci = sorted(REPO.glob(".*/workflows/ci.yml"))   # the forge folder by pattern: its name is kept out of the public export
    if not ci:
        pytest.skip("no workflow folder (public export)")
    jobs = _jobs_und_schritte(ci[0].read_text())
    checked = []
    for job, steps in jobs.items():
        prepare = [s for s in steps if _name(s).startswith("Prepare")]
        summary = [s for s in steps if _name(s) == "Summary"]
        if not prepare or not summary:
            continue
        checked.append(job)
        assert len(prepare) == 1 and len(summary) == 1, job
        assert _run_lines(prepare[0])[0] == "djk/tools/ci/load_sampler.sh start .ci-ergebnis || true", job
        assert _run_lines(summary[0])[0] == "djk/tools/ci/load_sampler.sh stop .ci-ergebnis || true", job
    assert {"quick", "full", "slow"} <= set(checked)
