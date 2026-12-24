#!/usr/bin/env python3
"""Guard that MAP.md matches the tree: every tracked top-level djk/ directory has one row,
no row is stale or duplicated, paths in the contract and state cells exist, gate suites are known.
Runs in the Pins step (djk/tools/pins_follow_up.sh); unit tests run in the py-tools suite.
Fix a finding by editing MAP.md by hand; a new djk/ directory needs a row.
Exit 0 ok, 1 findings, 2 cannot check (MAP.md, git or alles.sh --liste unreadable).
"""
import argparse
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

DIR_CELL = re.compile(r"^`(djk/[^`/\s]+)/?`$")
BACKTICKED = re.compile(r"`([^`]+)`")
SUITE_CELL = re.compile(r"suite:\s*(.*?)(?:\s·\s|$)")


@dataclass
class MapRow:
    directory: str
    purpose: str
    aliases: str
    contract: str
    tests: str
    state: str
    line: int


def parse_map(text: str) -> list[MapRow]:
    """Read the directory table: rows outside fenced code blocks whose first cell is a backticked djk/<name>."""
    rows: list[MapRow] = []
    in_fence = False
    for number, line in enumerate(text.splitlines(), start=1):
        stripped = line.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence or not stripped.startswith("|"):
            continue
        cells = [c.strip() for c in stripped.strip("|").split("|")]
        match = DIR_CELL.match(cells[0])
        if not match:
            continue
        cells += [""] * (6 - len(cells))
        rows.append(MapRow(match.group(1), cells[1], cells[2], cells[3], cells[4], cells[5], number))
    return rows


def top_level_dirs(tracked: Iterable[str]) -> set[str]:
    """djk/<name> for every tracked path djk/<name>/<more>; files directly in djk/ do not count."""
    found = set()
    for path in tracked:
        parts = path.split("/")
        if len(parts) >= 3 and parts[0] == "djk":
            found.add(f"djk/{parts[1]}")
    return found


def known_suite(name: str, suites: set[str]) -> bool:
    """A suite name is known when it is a gate suite or the base name of numbered or lettered parts."""
    if name in suites:
        return True
    part = re.compile(re.escape(name) + r"-(\d+|[a-z])")
    return any(part.fullmatch(s) for s in suites)


def _path_exists(path: str, tracked: set[str], prefixes: set[str]) -> bool:
    return path in tracked or path in prefixes


def _checked_paths(cell: str) -> list[str]:
    paths = []
    for raw in BACKTICKED.findall(cell):
        if not raw.startswith(("djk/", "docs/")):
            continue
        if any(ch in raw for ch in "*<{ "):
            continue
        path = re.sub(r":\d+$", "", raw.rstrip("/")).rstrip("/")
        paths.append(path)
    return paths


def check(rows: list[MapRow], tracked: set[str], suites: set[str]) -> list[str]:
    findings: list[str] = []
    tracked_dirs = top_level_dirs(tracked)
    prefixes = set()
    for path in tracked:
        parts = path.split("/")
        for i in range(1, len(parts)):
            prefixes.add("/".join(parts[:i]))

    seen: set[str] = set()
    for r in rows:
        if r.directory in seen:
            findings.append(f"MAP.md:{r.line}: duplicate row for {r.directory}")
        seen.add(r.directory)
        if r.directory not in tracked_dirs:
            findings.append(f"MAP.md:{r.line}: {r.directory} has no tracked file")
        for cell in (r.contract, r.state):
            for path in _checked_paths(cell):
                if not _path_exists(path, tracked, prefixes):
                    findings.append(f"MAP.md:{r.line}: dead path {path}")
        suite_match = SUITE_CELL.search(r.tests)
        if suite_match and not suite_match.group(1).startswith("none"):
            for name in (n.strip() for n in suite_match.group(1).split(",")):
                if name and not known_suite(name, suites):
                    findings.append(f"MAP.md:{r.line}: unknown suite {name}")
    for directory in sorted(tracked_dirs - seen):
        findings.append(f"MAP.md: missing row for {directory}")
    return findings


def _cannot(reason: str) -> int:
    print(f"map: cannot check: {reason}")
    return 2


def main(argv: list[str] | None = None) -> int:
    default_repo = Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser(description="Check MAP.md against the tree and the gate suites.")
    parser.add_argument("--repo", type=Path, default=default_repo)
    args = parser.parse_args(argv)
    repo: Path = args.repo

    try:
        text = (repo / "MAP.md").read_text(encoding="utf-8")
    except OSError as exc:
        return _cannot(f"MAP.md unreadable ({exc.strerror or exc})")

    try:
        listed = subprocess.run(["git", "-C", str(repo), "ls-files", "-z"],
                                capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.SubprocessError) as exc:
        return _cannot(f"git ls-files failed ({exc})")
    if listed.returncode != 0:
        return _cannot(f"git ls-files exited {listed.returncode}")
    tracked = {p for p in listed.stdout.split("\0") if p}

    try:
        liste = subprocess.run(["bash", str(repo / "djk/tools/alles.sh"), "--liste"],
                               capture_output=True, text=True, timeout=30, cwd=repo)
    except (OSError, subprocess.SubprocessError) as exc:
        return _cannot(f"alles.sh --liste failed ({exc})")
    if liste.returncode != 0:
        return _cannot(f"alles.sh --liste exited {liste.returncode}")
    suites = {line.strip() for line in liste.stdout.splitlines() if line.strip()}

    rows = parse_map(text)
    findings = check(rows, tracked, suites)
    if findings:
        print("\n".join(findings))
        return 1
    print(f"map: ok ({len(rows)} directories)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
