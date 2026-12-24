#!/usr/bin/env python3
"""merge_branch.py: merge a branch, regenerate the generated files on every merge, stop only on real conflicts.

    python3 djk/tools/merge_branch.py BRANCH [--no-commit]

Why: two branches that each add one tool both write "158 -> 159" into the counts and the generated tool tables; git merges that cleanly and the
result is wrong (160 is right). So the generators run on EVERY merge, not only when a file conflicted, and a conflict hunk that the regeneration
made identical on both sides is collapsed. A hunk with different sides is a real conflict: the command names the file, leaves the merge in
progress and commits nothing.

Exit codes: 0 merged (or nothing to merge), 1 real conflict or a generator failed (merge left in progress, nothing committed), 2 refused or
the merge could not start (nothing changed).
"""
import fnmatch
import os
import shutil
import subprocess
import sys

# Files that are written whole by a generator: a conflict in one of them is never resolved by hand, ours is taken and the generator rewrites it.
REGENERATED_WHOLE = [
    "djk/tests/zaehlstaende.json",
    "djk/ui/tests/support/routen_golden.json",
    "djk/contract/sequences/INDEX.json",
    "djk/contract/sequences/*.jsonl",
    "djk/tools/ui_luecken.txt",
    "djk/ui/presets/genre_stock.json",
    "docs/veroeffentlichung/public/skills/djk-craft/references/studio-stock.md",
]
COUNTS_FILE = "djk/tests/zaehlstaende.json"
# rewritten by the cheap generators: a conflict in one of them does not need the pins script
CHEAPLY_REGENERATED = (COUNTS_FILE, "djk/ui/presets/genre_stock.json", "docs/veroeffentlichung/public/skills/djk-craft/references/studio-stock.md")
PINS_SCRIPT = "djk/tools/pins_follow_up.sh"
CHEAP_GENERATORS = [
    ["node", "djk/tools/hand_tool_tables.mjs", "--write"],
    ["node", "djk/tools/zaehlstaende.mjs", "--schreiben"],
    ["python3", "djk/tools/eignung_build.py"],   # first: the genre stock reads the graph suitability of kategorien.json
    ["python3", "djk/tools/genre_cards.py"],
]
# Built from parts: no line of this file starts with a conflict marker.
OPEN = "<" * 7
SEP = "=" * 7
CLOSE = ">" * 7
PIN = ["taskset", "-c", "4-7,12-15", "systemd-run", "--user", "--scope", "-q", "-p", "MemoryMax=6G"]


def is_regenerated(path: str) -> bool:
    return any(fnmatch.fnmatchcase(path, pattern) for pattern in REGENERATED_WHOLE)


def _is_open(line: str) -> bool:
    return line.startswith(OPEN + " ") or line.rstrip("\r\n") == OPEN


def _is_sep(line: str) -> bool:
    return line.rstrip("\r\n") == SEP


def _is_close(line: str) -> bool:
    return line.startswith(CLOSE + " ") or line.rstrip("\r\n") == CLOSE


def collapse_identical_hunks(text: str) -> tuple[str, int]:
    """Replace every conflict hunk whose two sides are byte-identical by that side. Returns (new text, hunks collapsed).
    A hunk with different sides, and a hunk without its closing marker, stay as they are."""
    lines = text.splitlines(keepends=True)
    out: list[str] = []
    collapsed = 0
    i = 0
    while i < len(lines):
        if not _is_open(lines[i]):
            out.append(lines[i])
            i += 1
            continue
        sep = next((j for j in range(i + 1, len(lines)) if _is_sep(lines[j])), None)
        close = next((j for j in range(sep + 1, len(lines)) if _is_close(lines[j])), None) if sep is not None else None
        if sep is None or close is None:
            out.append(lines[i])
            i += 1
            continue
        ours, theirs = lines[i + 1:sep], lines[sep + 1:close]
        if ours == theirs:
            out.extend(ours)
            collapsed += 1
        else:
            out.extend(lines[i:close + 1])
        i = close + 1
    return "".join(out), collapsed


def generator_commands(conflicted_whole: set) -> list:
    """The commands that regenerate: the cheap generators always; the pins script (which calls them and the server-written goldens)
    when a regenerated file other than the cheaply regenerated ones was conflicted."""
    if any(p not in CHEAPLY_REGENERATED for p in conflicted_whole):
        return [[PINS_SCRIPT]]
    return [list(c) for c in CHEAP_GENERATORS]


_pin_prefix: list | None = None


def pinned(cmd: list) -> list:
    """The command under the CPU and memory pin of this machine when systemd-run works; plain otherwise (the gate container has no systemd)."""
    global _pin_prefix
    if _pin_prefix is None:
        _pin_prefix = []
        if shutil.which("systemd-run"):
            prefix = PIN if shutil.which("taskset") else PIN[3:]
            probe = subprocess.run([*prefix, "true"], capture_output=True)
            if probe.returncode == 0:
                _pin_prefix = prefix
    return [*_pin_prefix, *cmd]


def git(root: str, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["git", *args], cwd=root, capture_output=True, text=True)


def say(text: str) -> None:
    print(text, flush=True)


def refuse(text: str) -> int:
    print(f"merge_branch: {text}", file=sys.stderr, flush=True)
    return 2


def unmerged_stages(root: str) -> dict:
    """path -> set of stages (1 base, 2 ours, 3 theirs) of every unmerged index entry."""
    stages: dict = {}
    for entry in git(root, "ls-files", "-u", "-z").stdout.split("\0"):
        if not entry:
            continue
        meta, path = entry.split("\t", 1)
        stages.setdefault(path, set()).add(int(meta.split()[2]))
    return stages


def read_bytes(path: str) -> bytes | None:
    try:
        with open(path, "rb") as f:
            return f.read()
    except OSError:
        return None


def has_marker(data: bytes) -> bool:
    return any(_is_open(line.decode("utf-8", errors="replace")) for line in data.splitlines(keepends=True))


def changed_files(root: str) -> dict:
    """Tracked files whose working copy differs from the index, with a hash of the working copy."""
    names = [n for n in git(root, "diff", "--name-only", "-z").stdout.split("\0") if n]
    return {n: hash(read_bytes(os.path.join(root, n))) for n in names}


def run_generators(root: str, commands: list) -> list:
    """Run the commands that exist in this repository; returns the failed ones as text. A failure is reported after the conflicts,
    because a real conflict in code can break a generator too."""
    failed = []
    for cmd in commands:
        script = next(a for a in cmd if a.startswith("djk/"))
        if not os.path.exists(os.path.join(root, script)):
            continue
        r = subprocess.run(pinned(cmd), cwd=root, capture_output=True, text=True)
        if r.returncode != 0:
            failed.append(f"{' '.join(cmd)} (exit {r.returncode}): {(r.stdout + r.stderr).strip()[-600:]}")
    return failed


def main(argv: list) -> int:
    args = [a for a in argv if not a.startswith("--")]
    flags = [a for a in argv if a.startswith("--")]
    if len(args) != 1 or any(f != "--no-commit" for f in flags):
        return refuse("usage: python3 djk/tools/merge_branch.py BRANCH [--no-commit]")
    branch, commit = args[0], "--no-commit" not in flags

    top = git(".", "rev-parse", "--show-toplevel")
    if top.returncode != 0:
        return refuse("not inside a git work tree")
    root = top.stdout.strip()
    merge_head = git(root, "rev-parse", "--git-path", "MERGE_HEAD").stdout.strip()
    if os.path.exists(os.path.join(root, merge_head)):
        return refuse("merge in progress: finish or abort it first (git merge --abort)")
    if git(root, "status", "--porcelain").stdout.strip():
        return refuse("the work tree is not clean (git status --porcelain is not empty): commit or remove the changes first")

    merged = git(root, "-c", "merge.conflictStyle=merge", "merge", "--no-ff", "--no-commit", branch)
    in_progress = os.path.exists(os.path.join(root, merge_head))
    if not in_progress:
        if merged.returncode == 0:
            say(f"merged {branch}: already up to date")
            return 0
        return refuse(f"git merge could not start: {(merged.stdout + merged.stderr).strip()}")

    stages = unmerged_stages(root)
    whole = {p for p in stages if is_regenerated(p)}
    for path in sorted(whole):
        git(root, "checkout", "--ours", "--", path)

    before = changed_files(root)
    failures = run_generators(root, generator_commands(whole))
    after = changed_files(root)
    regenerated = {p for p, h in after.items() if before.get(p) != h} | whole

    collapsed_total = 0
    real = []
    for path in sorted(stages):
        if path in whole:
            continue
        full = os.path.join(root, path)
        data = read_bytes(full)
        if data is None or not {2, 3} <= stages[path] or b"\0" in data:
            real.append(path)  # deleted on one side, or binary: git left no markers to resolve
            continue
        new, n = collapse_identical_hunks(data.decode("utf-8", errors="surrogateescape"))
        if n:
            with open(full, "wb") as f:
                f.write(new.encode("utf-8", errors="surrogateescape"))
            collapsed_total += n
        if has_marker(new.encode("utf-8", errors="surrogateescape")):
            real.append(path)

    if real:
        for path in real:
            say(f"real conflict: {path}")
        for text in failures:
            say(f"generator failed: {text}")
        say("merge left in progress, nothing committed: resolve the files above, run djk/tools/pins_follow_up.sh, then commit")
        return 1
    if failures:
        for text in failures:
            say(f"generator failed: {text}")
        say("merge left in progress, nothing committed")
        return 1

    git(root, "add", "-u")
    if commit:
        done = git(root, "commit", "--no-edit")
        if done.returncode != 0:
            return refuse(f"git commit failed: {(done.stdout + done.stderr).strip()}")
    say(f"merged {branch}: {len(regenerated)} files regenerated, {collapsed_total} hunks collapsed")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
