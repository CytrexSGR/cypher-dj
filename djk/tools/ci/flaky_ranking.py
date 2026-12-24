#!/usr/bin/env python3
"""Rank the flaky tests of the runner's flaky-verlauf.txt by distinct runs in a time window.

Line format (written by sichere_ergebnis.sh): "<ISO8601Z> <run-name><TAB><suite><TAB><test>". The stamp is the
time the result was saved (the end of the run), not the time the test failed. Suites are normalised (shard letters
and package numbers dropped), so a test that moves between shards is one offender; a run counts once per test.

Usage: flaky_ranking.py HISTORY [--until ISO8601Z] [--days 14] [--min-runs 1] [--top N]
Prints count, first, last, suite, test (tab separated); "skipped: K" (malformed lines) goes to stderr.
"""
import argparse
import re
import sys
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Iterable

STAMP = "%Y-%m-%dT%H:%M:%SZ"
SHARD = re.compile(r"^(ui-seriell)-[a-z]$|^(ui-ruhig|mock_core|py-contract|py-tools|hand)-\d+$")


@dataclass(frozen=True)
class Entry:
    stamp: datetime
    run: str
    suite: str
    test: str


@dataclass
class Offender:
    suite: str
    test: str
    runs: list
    first: datetime
    last: datetime

    @property
    def count(self) -> int:
        return len(self.runs)


def normalise_suite(suite: str) -> str:
    m = SHARD.match(suite)
    return (m.group(1) or m.group(2)) if m else suite


def _parse_line(line: str):
    line = line.rstrip("\r\n")
    parts = line.split("\t", 2)
    if len(parts) != 3:
        return None
    head, suite, test = parts[0].split(), parts[1].strip(), parts[2].strip()
    if len(head) != 2 or not suite or not test:
        return None
    try:
        stamp = datetime.strptime(head[0], STAMP).replace(tzinfo=timezone.utc)
    except ValueError:
        return None
    return Entry(stamp, head[1], normalise_suite(suite), test)


def parse(lines: Iterable[str]):
    entries, skipped = [], 0
    for line in lines:
        e = _parse_line(line)
        if e is None:
            skipped += 1
        else:
            entries.append(e)
    return entries, skipped


def rank(entries: list, until: datetime, days: int = 14) -> list:
    since = until - timedelta(days=days)
    groups = {}
    for e in entries:
        if since <= e.stamp <= until:
            groups.setdefault((e.suite, e.test), []).append(e)
    out = []
    for (suite, test), es in groups.items():
        es.sort(key=lambda e: e.stamp)
        runs = list(dict.fromkeys(e.run for e in es))
        out.append(Offender(suite, test, runs, es[0].stamp, es[-1].stamp))
    out.sort(key=lambda o: o.test)
    out.sort(key=lambda o: o.suite)
    out.sort(key=lambda o: o.last, reverse=True)
    out.sort(key=lambda o: o.count, reverse=True)
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("history")
    ap.add_argument("--until", default=None, help="end of the window, ISO8601Z (default: now, UTC)")
    ap.add_argument("--days", type=int, default=14)
    ap.add_argument("--min-runs", type=int, default=1)
    ap.add_argument("--top", type=int, default=None, help="first N rows, ties at the cut included")
    a = ap.parse_args(argv)
    until = datetime.strptime(a.until, STAMP).replace(tzinfo=timezone.utc) if a.until else datetime.now(timezone.utc)
    with open(a.history, encoding="utf-8", errors="replace") as f:
        entries, skipped = parse(f)
    offenders = [o for o in rank(entries, until, a.days) if o.count >= a.min_runs]
    if a.top is not None and len(offenders) > a.top > 0:
        cut = offenders[a.top - 1].count
        offenders = [o for o in offenders if o.count >= cut]
    for o in offenders:
        print("\t".join((str(o.count), o.first.strftime(STAMP), o.last.strftime(STAMP), o.suite, o.test)))
    print(f"skipped: {skipped}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
