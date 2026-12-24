#!/usr/bin/env python3
"""Read the job pool of a gate run from its result folder: pool end, suites that got slower, new flaky tests.

Usage: pool_timeline.py RUN [--baseline PATH]... [--flaky-history PATH] [--min-seconds 60] [--max-slowdown 0.25]

RUN is a result folder (the top-level *.meta files written by alles.sh) or a flat copy (one line per suite:
"<suite> key=value ..."). It prints:

  pool end: N s            latest (start + seconds) minus earliest start over the suites with both fields
  suites without start: .. suites whose meta has no start= (they are left out of the pool end)
  slower: S run s vs ref s (+P %)
                           a suite whose reference (the largest seconds of the --baseline runs) is at least
                           --min-seconds and whose run is more than --max-slowdown above it
  new flaky: SUITE TEST    a line of RUN/flaky.txt that is not in the --flaky-history within the 14 days before the
                           first start of the run (history lines: "<ISO UTC time> <run>\\t<suite>\\t<test>")

The quiet stage (ruhig-N/ subfolders) and the flaky rerun (rerun/) are not part of the pool end on purpose: only the
top-level *.meta files count. The result folders on the runner are ~/cypherdj-ci/ci-ergebnis/<run>-<kind>, the newest 6 are kept.

Exit code: 0 no hit, 1 at least one slower or new flaky hit, 2 usage error or unreadable/empty run.
"""
import argparse
import sys
from datetime import datetime, timezone
from pathlib import Path


def _fields(words):
    """key=value words -> {key: int}; words without '=' and values that are not integers are ignored."""
    out = {}
    for w in words:
        k, sep, v = w.partition("=")
        if not sep:
            continue
        try:
            out[k] = int(v)
        except ValueError:
            pass
    return out


def read_metas(path):
    """A result folder (top-level *.meta only) or a flat file -> {suite: {field: int}}."""
    path = Path(path)
    metas = {}
    if path.is_dir():
        for f in sorted(path.glob("*.meta")):
            metas[f.stem] = _fields(f.read_text().split())
        return metas
    for line in path.read_text().splitlines():
        words = line.split()
        if words:
            metas[words[0]] = _fields(words[1:])
    return metas


def pool_end(metas):
    """max(start + seconds) - min(start) over the suites that have both fields."""
    both = [m for m in metas.values() if "start" in m and "seconds" in m]
    if not both:
        raise ValueError("no suite with start and seconds")
    return max(m["start"] + m["seconds"] for m in both) - min(m["start"] for m in both)


def slower_suites(run, baselines, min_seconds=60, max_slowdown=0.25):
    """-> [(suite, run seconds, reference seconds)], sorted by suite; reference = the largest baseline value."""
    hits = []
    for suite, m in run.items():
        refs = [b[suite]["seconds"] for b in baselines if "seconds" in b.get(suite, {})]
        if "seconds" not in m or not refs:
            continue
        ref = max(refs)
        if ref >= min_seconds and m["seconds"] > ref * (1 + max_slowdown):
            hits.append((suite, m["seconds"], ref))
    return sorted(hits)


def new_flaky(run_dir, history, first_start, days=14):
    """(suite, test) pairs of run_dir/flaky.txt that are not in the history in [first_start - days, first_start)."""
    flaky_file = Path(run_dir) / "flaky.txt"
    if not flaky_file.exists():
        return []
    low = first_start - days * 86400
    old = set()
    for line in Path(history).read_text().splitlines():
        parts = line.split("\t")
        if len(parts) != 3:
            continue
        try:
            t = datetime.strptime(parts[0].split()[0], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc).timestamp()
        except (ValueError, IndexError):
            continue
        if low <= t < first_start:
            old.add((parts[1], parts[2]))
    pairs = set()
    for line in flaky_file.read_text().splitlines():
        parts = line.split("\t")
        if len(parts) == 2 and (parts[0], parts[1]) not in old:
            pairs.add((parts[0], parts[1]))
    return sorted(pairs)


def _run(args):
    run = Path(args.run)
    metas = read_metas(run)
    print(f"pool end: {pool_end(metas)} s")
    no_start = sorted(s for s, m in metas.items() if "start" not in m)
    if no_start:
        print("suites without start: " + ",".join(no_start))
    hits = 0
    for suite, secs, ref in slower_suites(metas, [read_metas(b) for b in args.baseline], args.min_seconds, args.max_slowdown):
        print(f"slower: {suite} {secs} s vs {ref} s (+{round((secs / ref - 1) * 100)} %)")
        hits += 1
    if args.flaky_history:
        if not run.is_dir():
            raise ValueError("--flaky-history needs a result folder, a flat file has no flaky.txt")
        first_start = min(m["start"] for m in metas.values() if "start" in m)
        for suite, test in new_flaky(run, args.flaky_history, first_start):
            print(f"new flaky: {suite} {test}")
            hits += 1
    return 1 if hits else 0


def main(argv=None):
    ap = argparse.ArgumentParser(prog="pool_timeline.py", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("run", metavar="RUN", help="result folder or flat copy of the .meta lines")
    ap.add_argument("--baseline", action="append", default=[], help="baseline run (folder or flat file), repeatable")
    ap.add_argument("--flaky-history", help="flaky-verlauf.txt of the runner")
    ap.add_argument("--min-seconds", type=int, default=60)
    ap.add_argument("--max-slowdown", type=float, default=0.25)
    try:
        args = ap.parse_args(argv)
    except SystemExit as e:
        return int(e.code or 0) if isinstance(e.code, int) else 2
    try:
        return _run(args)
    except (ValueError, OSError) as e:
        print(f"pool_timeline: {e}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
