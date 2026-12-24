"""queue_times.py: queue wait and runner busy time from a copy of the forge's job table."""
import sqlite3
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
SCRIPT = TOOLS / "ci" / "queue_times.py"

T0 = int(datetime(2026, 12, 19, 10, 0, tzinfo=timezone.utc).timestamp())
MIN = 60


def make_db(tmp_path, jobs, with_job_table=True):
    """jobs: (repo_id, name, status, created, started, stopped)."""
    db = tmp_path / "forge.db"
    con = sqlite3.connect(db)
    con.execute("CREATE TABLE repository (id INTEGER, lower_name TEXT)")
    con.execute('CREATE TABLE action_run (id INTEGER, repo_id INTEGER, "index" INTEGER, ref TEXT)')
    if with_job_table:
        con.execute(
            "CREATE TABLE action_run_job (id INTEGER, run_id INTEGER, name TEXT, status INTEGER,"
            " created INTEGER, started INTEGER, stopped INTEGER)"
        )
    con.execute("INSERT INTO repository VALUES (1, 'cypher-dj'), (2, 'other')")
    for i, (repo_id, name, status, created, started, stopped) in enumerate(jobs, start=1):
        con.execute("INSERT INTO action_run VALUES (?, ?, ?, 'refs/heads/x')", (i, repo_id, i))
        if with_job_table:
            con.execute(
                "INSERT INTO action_run_job VALUES (?, ?, ?, ?, ?, ?, ?)",
                (i, i, name, status, created, started, stopped),
            )
    con.commit()
    con.close()
    return db


def run(db, *extra):
    return subprocess.run(
        [sys.executable, str(SCRIPT), "--db", str(db), "--repo", "cypher-dj", *extra],
        capture_output=True,
        text=True,
    )


def quick(wait_min, run_min, status=1, offset_min=0):
    created = T0 + offset_min * MIN
    started = created + int(wait_min * MIN)
    return (1, "quick", status, created, started, started + int(run_min * MIN))


def test_wait_is_started_minus_created(tmp_path):
    db = make_db(tmp_path, [quick(0, 22), quick(10, 22), quick(20, 22)])
    r = run(db)
    assert r.returncode == 0, r.stderr
    assert "quick n=3" in r.stdout
    assert "wait_p50=10.0" in r.stdout
    assert "wait_max=20.0" in r.stdout
    assert "run_p50=22.0" in r.stdout


def test_short_jobs_are_left_out_of_the_wait(tmp_path):
    created = T0
    db = make_db(tmp_path, [(1, "quick", 1, created, created + 30 * MIN, created + 30 * MIN + 2)])
    r = run(db)
    assert "quick n=0 short=1 never_started=0" in r.stdout
    assert "wait_p50" not in r.stdout


def test_never_started_is_counted_not_measured(tmp_path):
    db = make_db(tmp_path, [(1, "quick", 3, T0, 0, 0)])
    r = run(db)
    assert "never_started=1" in r.stdout
    assert "quick n=0" in r.stdout


def test_skipped_jobs_are_ignored(tmp_path):
    db = make_db(tmp_path, [(1, "full", 4, T0, T0 + 5, T0 + 6), quick(1, 22)])
    r = run(db)
    lines = r.stdout.splitlines()
    assert not any(line.startswith("full") for line in lines)
    assert any(line.startswith("quick") for line in lines)


def test_other_repositories_are_ignored(tmp_path):
    other = (2, "quick", 1, T0, T0 + 99 * MIN, T0 + 99 * MIN + 22 * MIN)
    db = make_db(tmp_path, [quick(1, 22), other])
    r = run(db)
    assert "wait_max=99.0" not in r.stdout
    assert "quick n=1" in r.stdout


def test_busy_hours_merge_overlapping_jobs(tmp_path):
    jobs = [
        (1, "quick", 1, T0, T0, T0 + 30 * MIN),
        (1, "quick", 1, T0 + 15 * MIN, T0 + 15 * MIN, T0 + 45 * MIN),
    ]
    r = run(make_db(tmp_path, jobs))
    assert "busy_h=0.8" in r.stdout


def test_since_and_until_bound_the_window(tmp_path):
    day = 24 * 60
    db = make_db(tmp_path, [quick(1, 22, offset_min=-day), quick(2, 22)])
    r = run(db, "--since", "2026-12-19", "--until", "2026-12-19")
    assert "quick n=1" in r.stdout
    assert "span_h=24.0" in r.stdout


def test_no_jobs_in_range_says_so_and_exits_0(tmp_path):
    r = run(make_db(tmp_path, [quick(1, 22)]), "--since", "2027-01-01")
    assert r.returncode == 0
    assert r.stdout.strip() == "no jobs in range"


def test_a_missing_table_is_a_clear_error(tmp_path):
    r = run(make_db(tmp_path, [], with_job_table=False))
    assert r.returncode == 2
    assert "action_run_job" in r.stderr
