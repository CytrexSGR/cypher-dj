#!/usr/bin/env python3
"""Measures CI queue wait and runner busy time from the forge's job table.
Per job name: wait = started - created (minutes), run = stopped - started; plus the share of the
span in which at least one job ran (utilisation). Skipped jobs are ignored, runs shorter than
--min-run-s are counted apart. The database is a read-only copy handed over by the steering instance.
"""
import argparse
import sqlite3
import statistics
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone

NEEDED = {
    "repository": ("id", "lower_name"),
    "action_run": ("id", "repo_id"),
    "action_run_job": ("run_id", "name", "status", "created", "started", "stopped"),
}
QUERY = (
    "SELECT j.name, j.status, j.created, j.started, j.stopped "
    "FROM action_run_job j JOIN action_run r ON r.id = j.run_id JOIN repository p ON p.id = r.repo_id "
    "WHERE p.lower_name = ? AND j.created >= ? AND j.created < ?"
)
STATUS_SKIPPED = 4
NO_UPPER_BOUND = 2**62


def fail(message):
    print(f"queue_times: {message}", file=sys.stderr)
    sys.exit(2)


def day_start(text):
    try:
        day = datetime.strptime(text, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except ValueError:
        fail(f"bad date {text!r}, expected YYYY-MM-DD")
    return day


def check_schema(con):
    for table, columns in NEEDED.items():
        found = [row[1] for row in con.execute(f'PRAGMA table_info("{table}")')]
        if not found:
            fail(f"no table {table}")
        for column in columns:
            if column not in found:
                fail(f"table {table} lacks {column}")


def percentiles(values):
    if len(values) == 1:
        return values[0], values[0], values[0]
    q = statistics.quantiles(values, n=100, method="inclusive")
    return q[49], q[74], q[89]


def union_seconds(intervals):
    total, end = 0, None
    for a, b in sorted(intervals):
        if end is None or a > end:
            total += b - a
            end = b
        elif b > end:
            total += b - end
            end = b
    return total


def minutes(seconds):
    return f"{seconds / 60:.1f}"


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--db", required=True)
    ap.add_argument("--repo", required=True)
    ap.add_argument("--since")
    ap.add_argument("--until")
    ap.add_argument("--min-run-s", type=int, default=60)
    args = ap.parse_args()

    lower = int(day_start(args.since).timestamp()) if args.since else 0
    upper = (
        int((day_start(args.until) + timedelta(days=1)).timestamp()) if args.until else NO_UPPER_BOUND
    )

    try:
        con = sqlite3.connect(f"file:{args.db}?mode=ro", uri=True)
        check_schema(con)
        rows = con.execute(QUERY, (args.repo.lower(), lower, upper)).fetchall()
    except sqlite3.Error as e:
        fail(f"cannot read {args.db}: {e}")
    rows = [r for r in rows if r[1] != STATUS_SKIPPED]
    if not rows:
        print("no jobs in range")
        return 0

    waits, runs = defaultdict(list), defaultdict(list)
    short, never = defaultdict(int), defaultdict(int)
    names = set()
    busy = []
    for name, _status, created, started, stopped in rows:
        names.add(name)
        if not started:
            never[name] += 1
            continue
        if stopped > started:
            busy.append((started, stopped))
        run = stopped - started
        if run < args.min_run_s:
            short[name] += 1
            continue
        waits[name].append(started - created)
        runs[name].append(run)

    for name in sorted(names):
        line = f"{name} n={len(waits[name])} short={short[name]} never_started={never[name]}"
        if waits[name]:
            p50, p75, p90 = percentiles(waits[name])
            line += (
                f" wait_p50={minutes(p50)} wait_p75={minutes(p75)} wait_p90={minutes(p90)}"
                f" wait_max={minutes(max(waits[name]))} run_p50={minutes(percentiles(runs[name])[0])}"
            )
        print(line)

    busy_s = union_seconds(busy)
    if args.since and args.until:
        span_s = upper - lower
    else:
        span_s = max(r[4] for r in rows) - min(r[2] for r in rows)
    utilisation = busy_s / span_s * 100 if span_s > 0 else 0.0
    print(f"busy_h={busy_s / 3600:.1f} span_h={max(span_s, 0) / 3600:.1f} utilisation={utilisation:.1f}%")
    return 0


if __name__ == "__main__":
    sys.exit(main())
