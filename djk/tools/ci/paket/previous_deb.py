#!/usr/bin/env python3
"""previous_deb.py DIR NEW_VERSION: print the previous released cypher-dj package in DIR.

Only files named cypher-dj_<v>_amd64.deb count, and only when <v> has no "+safety" (a safety build is never a release).
The result is the one with the highest version strictly lower than NEW_VERSION. DIR is listed, not walked.
Exit 0 and the path on stdout; exit 2 and "no previous package in DIR" on stderr when there is none.
"""
import os
import re
import subprocess
import sys

NAME = re.compile(r"^cypher-dj_(?P<v>.+)_amd64\.deb$")


def dpkg_compare(a, b):
    """-1, 0 or 1 as dpkg orders the two versions."""
    for op, result in (("lt", -1), ("gt", 1)):
        if subprocess.run(["dpkg", "--compare-versions", a, op, b], check=False).returncode == 0:
            return result
    return 0


def pick_previous(debs, new_version, compare=dpkg_compare):
    """Return the entry of debs with the highest version strictly below new_version, or None."""
    best, best_v = None, None
    for path in debs:
        m = NAME.match(os.path.basename(path))
        if not m:
            continue
        v = m.group("v")
        if "+safety" in v:
            continue
        if compare(v, new_version) >= 0:
            continue
        if best is None or compare(v, best_v) > 0:
            best, best_v = path, v
    return best


def main(argv):
    if len(argv) != 3:
        print("usage: previous_deb.py DIR NEW_VERSION", file=sys.stderr)
        return 2
    folder, new_version = argv[1], argv[2]
    try:
        names = sorted(os.listdir(folder))
    except OSError:
        names = []
    found = pick_previous([os.path.join(folder, n) for n in names], new_version)
    if found is None:
        print(f"no previous package in {folder}", file=sys.stderr)
        return 2
    print(found)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
