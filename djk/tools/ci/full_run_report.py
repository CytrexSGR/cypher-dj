#!/usr/bin/env python3
"""The full-run marker: one plain-text file per commit, one line per stage and per suite.
  full_run_report.py write --gate DIR --slow DIR --stages DIR --run N --sha SHA [--store DIR]
  full_run_report.py last [--store DIR]
  full_run_report.py coverage --liste FILE            (the marker on stdin)
write:    reads DIR/SUMMARY.md of the gate folder and of the slow folder (a missing file gives no suite lines) and <stages>/<stage>.rc
          (pins, sieve, gate, quiet, slow: one integer each; 0 green, 3 load-skipped, any other number red, missing or not a number not-run).
          Writes the marker to <store>/<sha>, copies the summaries to <store>/<sha>.d/gate.md and slow.md (those that exist), keeps the
          newest 20 markers by mtime (older ones go with their .d folder), prints the marker. Exit 0 when GREEN, 1 when RED.
          The header says GREEN only when all five stages are green, so a red pins step makes the marker RED.
          --store default: $CI_FULL_RUN, else ~/cypherdj-ci/full-run.
last:     prints "last full run: run <N> <sha12> <date> <GREEN|RED> (red stages: a,b) <age> ago" for the newest marker (the parenthesis only
          when RED; it names every stage that is not green), or "last full run: none". When RED a second line "::warning::..." follows.
          Always exit 0. Age: whole hours below 48 h, else whole days.
coverage: names every suite of --liste (one per line) that the marker neither has a suite line for nor a missing line for, and that the rules
          below do not explain: "unexplained <n>", then "unexplained <suite>" per suite. Exit 0 when n is 0, else 1.
          Explained: ui-ruhig by any ui-ruhig-<n>; mock_core, py-contract, py-tools, hand by any <base>-<n>; ui-seriell-<x> without a line
          (the gate plans no empty shard).
Marker format (the contract between job, command and readers):
  full-run <run> <sha> <UTC date, YYYY-MM-DDTHH:MM:SSZ> <GREEN|RED>
  stage <pins|sieve|gate|quiet|slow> <green|red|load-skipped|not-run>
  suite <gate|quiet|slow> <suite> <green|red|flaky|quarantined|load-skipped|not-run> passed=<n> failed=<n> skipped=<n> seconds=<n>
  missing <suite> <reason>
Order: header, the five stage lines, the suite lines in table order (gate summary, then slow summary), the missing lines.
Suite state, first match wins: under "Not run" -> not-run; under "Failing tests" -> red; table exit != 0 -> red; under "Skipped for load" ->
load-skipped; under "Flaky" -> flaky; under "Quarantined" -> quarantined; else green. Headings are matched by prefix. The gate's summary is
parsed as text (alles_report.py is not imported).
"""
import argparse
import os
import re
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

# heading prefixes of SUMMARY.md sections (the long headings carry suffixes)
NOT_RUN = "## Not run"
FAILING = "## Failing tests"
FLAKY = "## Flaky"
QUARANTINED = "## Quarantined failures"
SKIPPED_LOAD = "## Skipped for load"
SECTION_PREFIXES = {
    NOT_RUN: "not_run",
    FAILING: "failing",
    FLAKY: "flaky",
    QUARANTINED: "quarantined",
    SKIPPED_LOAD: "skipped_load",
}
# suites of the quiet stage: core-ruhig, generator-ruhig, ui-ruhig, ui-ruhig-<digits>
QUIET_NAME = re.compile(r"^(core-ruhig|generator-ruhig|ui-ruhig(-\d+)?)$")
STAGES = ("pins", "sieve", "gate", "quiet", "slow")
KEEP = 20
# base names the gate splits into numbered shards
SHARDED_BASES = ("mock_core", "py-contract", "py-tools", "hand")


def default_store():
    return Path(os.environ.get("CI_FULL_RUN") or Path.home() / "cypherdj-ci" / "full-run")


def stage_state(stages_dir, stage):
    try:
        rc = int((Path(stages_dir) / f"{stage}.rc").read_text().strip())
    except (OSError, ValueError):
        return "not-run"
    return {0: "green", 3: "load-skipped"}.get(rc, "red")


def parse_summary(text):
    """-> (rows, sections). rows: [(suite, passed, failed, skipped, seconds, exit)], sections: kind -> {suite: reason or ''}."""
    rows = []
    sections = {kind: {} for kind in SECTION_PREFIXES.values()}
    current = None
    for line in text.splitlines():
        if line.startswith("|"):
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if len(cells) == 6 and cells[0] != "suite" and all(re.fullmatch(r"-?\d+", c) for c in cells[1:]):
                rows.append((cells[0], *map(int, cells[1:])))
            continue
        if line.startswith("## "):
            current = next((kind for prefix, kind in SECTION_PREFIXES.items() if line.startswith(prefix)), None)
            continue
        if line.startswith("# ") or line.startswith("Result:"):
            current = None
            continue
        if current is None:
            continue
        if line.startswith("### "):
            sections[current].setdefault(line[4:].strip(), "")
        elif current == "not_run" and line.startswith("- "):
            name, _, reason = line[2:].partition(":")
            sections["not_run"].setdefault(name.strip(), reason.strip())
    return rows, sections


def suite_state(name, code, sections):
    if name in sections["not_run"]:
        return "not-run"
    if name in sections["failing"] or code != 0:
        return "red"
    if name in sections["skipped_load"]:
        return "load-skipped"
    if name in sections["flaky"]:
        return "flaky"
    if name in sections["quarantined"]:
        return "quarantined"
    return "green"


def suite_lines(summary_path, from_slow):
    """-> (suite lines, missing lines) of one summary file; a missing file gives nothing."""
    try:
        text = Path(summary_path).read_text()
    except OSError:
        return [], []
    rows, sections = parse_summary(text)
    lines = []
    for name, passed, failed, skipped, seconds, code in rows:
        stage = "slow" if from_slow else ("quiet" if QUIET_NAME.match(name) else "gate")
        state = suite_state(name, code, sections)
        lines.append(f"suite {stage} {name} {state} passed={passed} failed={failed} skipped={skipped} seconds={seconds}")
    have = {r[0] for r in rows}
    missing = [f"missing {name} {reason or 'not run'}" for name, reason in sections["not_run"].items() if name not in have]
    return lines, missing


def prune(store, keep_sha):
    markers = [p for p in store.iterdir() if p.is_file() and not p.name.startswith(".")]
    others = sorted((p for p in markers if p.name != keep_sha), key=lambda p: (p.stat().st_mtime, p.name), reverse=True)
    for old in others[KEEP - 1:]:
        old.unlink()
        shutil.rmtree(store / (old.name + ".d"), ignore_errors=True)


def cmd_write(args):
    store = Path(args.store) if args.store else default_store()
    states = {s: stage_state(args.stages, s) for s in STAGES}
    gate_lines, gate_missing = suite_lines(Path(args.gate) / "SUMMARY.md", False)
    slow_lines, slow_missing = suite_lines(Path(args.slow) / "SUMMARY.md", True)
    green = all(v == "green" for v in states.values())
    date = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    out = [f"full-run {args.run} {args.sha} {date} {'GREEN' if green else 'RED'}"]
    out += [f"stage {s} {states[s]}" for s in STAGES]
    out += gate_lines + slow_lines + gate_missing + slow_missing
    text = "\n".join(out) + "\n"
    store.mkdir(parents=True, exist_ok=True)
    detail = store / f"{args.sha}.d"
    shutil.rmtree(detail, ignore_errors=True)
    for folder, name in ((args.gate, "gate.md"), (args.slow, "slow.md")):
        src = Path(folder) / "SUMMARY.md"
        if src.is_file():
            detail.mkdir(exist_ok=True)
            shutil.copyfile(src, detail / name)
    tmp = store / f".{args.sha}.tmp"
    tmp.write_text(text)
    os.replace(tmp, store / args.sha)
    prune(store, args.sha)
    sys.stdout.write(text)
    return 0 if green else 1


def newest_marker(store):
    try:
        files = [p for p in Path(store).iterdir() if p.is_file() and not p.name.startswith(".")]
    except OSError:
        return None
    return max(files, key=lambda p: (p.stat().st_mtime, p.name), default=None)


def age_text(then):
    hours = int((datetime.now(timezone.utc) - then).total_seconds() // 3600)
    hours = max(hours, 0)
    return f"{hours}h" if hours < 48 else f"{hours // 24}d"


def cmd_last(args):
    path = newest_marker(Path(args.store) if args.store else default_store())
    if path is None:
        print("last full run: none")
        return 0
    lines = path.read_text().splitlines()
    head = lines[0].split() if lines else []
    if len(head) != 5 or head[0] != "full-run":
        print(f"last full run: unreadable marker {path.name}")
        return 0
    _, run_no, sha, date, state = head
    try:
        then = datetime.strptime(date, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        age = age_text(then)
    except ValueError:
        age = age_text(datetime.fromtimestamp(path.stat().st_mtime, timezone.utc))
    bad = [l.split()[1] for l in lines if l.startswith("stage ") and len(l.split()) == 3 and l.split()[2] != "green"]
    if state == "RED":
        names = ",".join(bad) or "none"
        print(f"last full run: run {run_no} {sha[:12]} {date} RED (red stages: {names}) {age} ago")
        print(f"::warning::last full run is red: run {run_no} {sha[:12]}, red stages {names}")
    else:
        print(f"last full run: run {run_no} {sha[:12]} {date} {state} {age} ago")
    return 0


def explained(name, have):
    if name in have:
        return True
    if name == "ui-ruhig":
        return any(re.fullmatch(r"ui-ruhig-\d+", h) for h in have)
    for base in SHARDED_BASES:
        if name == base:
            return any(re.fullmatch(re.escape(base) + r"-\d+", h) for h in have)
    return name.startswith("ui-seriell-")


def cmd_coverage(args):
    have = set()
    for line in sys.stdin.read().splitlines():
        parts = line.split()
        if len(parts) >= 3 and parts[0] == "suite":
            have.add(parts[2])
        elif len(parts) >= 2 and parts[0] == "missing":
            have.add(parts[1])
    names = [l.strip() for l in Path(args.liste).read_text().splitlines() if l.strip()]
    bad = [n for n in names if not explained(n, have)]
    print(f"unexplained {len(bad)}")
    for n in bad:
        print(f"unexplained {n}")
    return 0 if not bad else 1


def main(argv=None):
    ap = argparse.ArgumentParser(description="full-run marker: write, last, coverage")
    sub = ap.add_subparsers(dest="cmd", required=True)
    w = sub.add_parser("write")
    w.add_argument("--gate", required=True)
    w.add_argument("--slow", required=True)
    w.add_argument("--stages", required=True)
    w.add_argument("--run", required=True)
    w.add_argument("--sha", required=True)
    w.add_argument("--store")
    w.set_defaults(func=cmd_write)
    la = sub.add_parser("last")
    la.add_argument("--store")
    la.set_defaults(func=cmd_last)
    co = sub.add_parser("coverage")
    co.add_argument("--liste", required=True)
    co.set_defaults(func=cmd_coverage)
    args = ap.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
