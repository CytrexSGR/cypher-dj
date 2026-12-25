#!/usr/bin/env python3
"""Keeps djk/starter/factory_graphs.json: the sha256 of every device graph the releases shipped. With it djk-starter knows an installed
graph nobody changed and brings it up to date.

    factory_graphs.py REF...         adds the graphs of these releases (git tags or commits)
    factory_graphs.py --check REF    returns 1 and names the graphs of REF that the list does not know (release.sh asks for the last release)
"""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
LIST = REPO / "djk" / "starter" / "factory_graphs.json"
FOLDER = "djk/instruments/modular_dsp/demos/"


def git(*args: str) -> bytes:
    return subprocess.run(["git", "-C", str(REPO), *args], check=True, capture_output=True).stdout


def shipped(ref: str) -> dict[str, str]:
    """Graph name to sha256 of its file in `ref`."""
    r: dict[str, str] = {}
    for line in git("ls-tree", "-r", ref).decode().splitlines():
        head, path = line.split("\t", 1)
        if path.startswith(FOLDER) and path.endswith(".json") and not path.endswith("/MANIFEST.json"):
            r[Path(path).stem] = hashlib.sha256(git("cat-file", "blob", head.split()[2])).hexdigest()
    return r


def main(args: list[str]) -> int:
    known: dict[str, list[str]] = json.loads(LIST.read_text(encoding="utf-8")) if LIST.is_file() else {}
    check = args[:1] == ["--check"]
    refs = args[1:] if check else args
    if not refs or any(a.startswith("-") for a in refs):
        print(__doc__, file=sys.stderr)
        return 2
    missing = [(name, h) for ref in refs for name, h in shipped(ref).items() if h not in known.get(name, [])]
    if check:
        for name, _ in missing:
            print(f"factory_graphs: {name} is not in {LIST.name}", file=sys.stderr)
        return 1 if missing else 0
    for name, h in missing:
        if h not in known.setdefault(name, []):
            known[name].append(h)
    LIST.write_text(json.dumps(dict(sorted(known.items())), indent=1) + "\n", encoding="utf-8")
    print(f"factory_graphs: {len(known)} graphs, {sum(map(len, known.values()))} versions")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
