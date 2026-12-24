"""merge_branch.py: merge a branch, regenerate counts and generated tables on every merge, stop only on real conflicts."""
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import merge_branch as mb  # noqa: E402

SCRIPT = Path(mb.__file__).resolve()
REPO_ROOT = SCRIPT.parents[2]

# The conflict markers are built from parts so that no line of this file starts with one (a scan for leftover markers must not hit the test itself).
OURS = "<" * 7 + " ours"
SEP = "=" * 7
THEIRS = ">" * 7 + " theirs"
MARKER_RE = r"^<{7} "


def hunk(ours: str, theirs: str) -> str:
    return f"{OURS}\n{ours}{SEP}\n{theirs}{THEIRS}\n"


def git(cwd, *args, check=True):
    r = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True)
    if check and r.returncode != 0:
        raise AssertionError(f"git {' '.join(args)} failed: {r.stdout}{r.stderr}")
    return r


def test_collapse_identical_hunks_removes_equal_sides():
    text = "head\n" + hunk("same one\n", "same one\n") + "middle\n" + hunk("a\nb\n", "a\nb\n") + "tail\n"
    new, n = mb.collapse_identical_hunks(text)
    assert n == 2
    assert new == "head\nsame one\nmiddle\na\nb\ntail\n"


def test_collapse_keeps_real_conflict():
    different = hunk("mine\n", "yours\n")
    text = "head\n" + hunk("same\n", "same\n") + "middle\n" + different + "tail\n"
    new, n = mb.collapse_identical_hunks(text)
    assert n == 1
    assert new == "head\nsame\nmiddle\n" + different + "tail\n"


def test_collapse_leaves_an_unterminated_hunk_alone():
    text = f"head\n{OURS}\nx\n{SEP}\nx\n"
    assert mb.collapse_identical_hunks(text) == (text, 0)


def test_is_regenerated_matches_globs():
    assert mb.is_regenerated("djk/contract/sequences/uhr_golden.jsonl")
    assert mb.is_regenerated("djk/tests/zaehlstaende.json")
    assert mb.is_regenerated("djk/tools/ui_luecken.txt")
    assert not mb.is_regenerated("djk/hand/hand.ts")
    assert not mb.is_regenerated("djk/hand/AUFRUF.md")


def test_generator_plan_by_conflicted_goldens():
    plain = mb.generator_commands(set())
    assert [c[1] for c in plain] == ["djk/tools/hand_tool_tables.mjs", "djk/tools/zaehlstaende.mjs", "djk/tools/eignung_build.py", "djk/tools/genre_cards.py"]
    only_counts = mb.generator_commands({"djk/tests/zaehlstaende.json"})
    assert only_counts == plain
    assert mb.generator_commands({"djk/ui/presets/genre_stock.json"}) == plain
    pins = mb.generator_commands({"djk/ui/tests/support/routen_golden.json"})
    assert pins == [["djk/tools/pins_follow_up.sh"]]


def test_refuses_dirty_tree(tmp_path):
    git(tmp_path, "init", "-q")
    (tmp_path / "untracked.txt").write_text("x\n")
    before = git(tmp_path, "status", "--porcelain").stdout
    r = subprocess.run([sys.executable, str(SCRIPT), "other"], cwd=tmp_path, capture_output=True, text=True)
    assert r.returncode == 2, r.stdout + r.stderr
    assert "not clean" in (r.stdout + r.stderr)
    assert git(tmp_path, "status", "--porcelain").stdout == before


def test_refuses_outside_a_git_work_tree(tmp_path):
    r = subprocess.run([sys.executable, str(SCRIPT), "other"], cwd=tmp_path, capture_output=True, text=True,
                       env={**os.environ, "GIT_CEILING_DIRECTORIES": str(tmp_path.parent)})
    assert r.returncode == 2, r.stdout + r.stderr
    assert "git work tree" in (r.stdout + r.stderr)


# ---- integration: a clone of this repository ----

needs_repo = pytest.mark.skipif(
    shutil.which("node") is None or shutil.which("git") is None or not (REPO_ROOT / ".git").exists(),
    reason="needs node, git and a git checkout of the repository (not the public export)")


def make_clone(tmp_path: Path) -> Path:
    clone = tmp_path / "r"
    git(tmp_path, "clone", "-q", "--shared", str(REPO_ROOT), str(clone))
    git(clone, "config", "user.name", "Test")
    git(clone, "config", "user.email", "test@example.invalid")
    git(clone, "config", "commit.gpgsign", "false")
    # A CI checkout is a detached HEAD, and so is its clone: the tests need a named base branch.
    git(clone, "switch", "-q", "-c", "merge-test-base")
    for sub in ("hand", "ui"):
        src = REPO_ROOT / "djk" / sub / "node_modules"
        if src.exists():
            (clone / "djk" / sub / "node_modules").symlink_to(src)
    with open(clone / ".git" / "info" / "exclude", "a") as f:
        f.write("node_modules\n")
    return clone


def edit(path: Path, fn):
    text = path.read_text()
    new = fn(text)
    assert new != text, f"edit of {path} changed nothing"
    path.write_text(new)


def add_tool(clone: Path, name: str, array_file: str, klass: str, after_line: str):
    """Append a tool as the last element of the WERKZEUGE_* array of `array_file` and a class line after `after_line` of HAND_KLASSEN."""
    entry = (f"  {{ name: '{name}', description: 'Probe {name[-1]}.',\n"
             "    inputSchema: { type: 'object', properties: {} },\n"
             "    lauf: async () => ({ code: 200, j: {} }) },\n")

    def tool(text: str) -> str:
        start = text.index("export const WERKZEUGE_")
        end = text.index("\n];", start) + 1
        return text[:end] + entry + text[end:]

    def klasse(text: str) -> str:
        lines = text.split("\n")
        i = lines.index(after_line)
        lines.insert(i + 1, f"  {name}: {klass},")
        return "\n".join(lines)

    edit(clone / "djk" / "hand" / array_file, tool)
    edit(clone / "djk" / "ui" / "http" / "hand_klassen.ts", klasse)


def node(clone: Path, *args):
    return subprocess.run(["node", *args], cwd=clone, capture_output=True, text=True)


def generated_count(clone: Path) -> int:
    text = (clone / "djk" / "hand" / "AUFRUF.md").read_text()
    m = re.search(r"<!-- generated:hand-tools -->\n(\d+) tools:", text)
    assert m, "generated block head not found"
    return int(m.group(1))


def tool_count(clone: Path) -> int:
    import json
    return json.loads((clone / "djk" / "tests" / "zaehlstaende.json").read_text())["hand_werkzeuge"]


def branch_with_tool(clone: Path, base: str, branch: str, name: str, array_file: str, klass: str, after_line: str):
    git(clone, "switch", "-q", "-c", branch, base)
    add_tool(clone, name, array_file, klass, after_line)
    for cmd in (["djk/tools/hand_tool_tables.mjs", "--write"], ["djk/tools/zaehlstaende.mjs", "--schreiben"]):
        r = node(clone, *cmd)
        assert r.returncode == 0, r.stdout + r.stderr
    git(clone, "commit", "-q", "-a", "-m", f"add {name}")
    git(clone, "switch", "-q", base)


def run_merge(clone: Path, branch: str):
    return subprocess.run([sys.executable, str(SCRIPT), branch], cwd=clone, capture_output=True, text=True)


def marker_files(clone: Path) -> set:
    r = git(clone, "grep", "-l", "-E", MARKER_RE, check=False)
    return set(r.stdout.split())


@needs_repo
def test_two_branches_each_adding_a_tool_merge_cleanly(tmp_path):
    clone = make_clone(tmp_path)
    base = git(clone, "branch", "--show-current").stdout.strip()
    base_sha = git(clone, "rev-parse", "HEAD").stdout.strip()
    n0, g0 = tool_count(clone), generated_count(clone)
    assert n0 == g0
    markers0 = marker_files(clone)
    branch_with_tool(clone, base, "a", "probe_a", "hand_vox.ts", "L", "  // read")
    branch_with_tool(clone, base, "b", "probe_b", "hand_riser.ts", "S", "  // write")
    summaries = []
    for branch in ("a", "b"):
        r = run_merge(clone, branch)
        assert r.returncode == 0, r.stdout + r.stderr
        assert f"merged {branch}:" in r.stdout
        summaries.append(r.stdout.strip().splitlines()[-1])
    # git alone merges the second branch cleanly to n0 + 1 (both sides wrote the same count): the regeneration is what makes it n0 + 2
    assert re.fullmatch(r"merged b: [1-9]\d* files regenerated, \d+ hunks collapsed", summaries[1]), summaries
    assert marker_files(clone) <= markers0
    assert node(clone, "djk/tools/zaehlstaende.mjs").returncode == 0
    assert node(clone, "djk/tools/hand_tool_tables.mjs").returncode == 0
    assert tool_count(clone) == n0 + 2
    assert generated_count(clone) == n0 + 2
    assert git(clone, "status", "--porcelain").stdout == ""
    assert git(clone, "rev-list", "--merges", "--count", f"{base_sha}..HEAD").stdout.strip() == "2"


@needs_repo
def test_real_conflict_stops_without_commit(tmp_path):
    clone = make_clone(tmp_path)
    base = git(clone, "branch", "--show-current").stdout.strip()
    doc = clone / "djk" / "hand" / "AUFRUF.md"
    line = "# djk-hand: Cypher's hand for djk (MCP, stdio)"
    assert line in doc.read_text()
    for branch, word in (("a", "alpha"), ("b", "beta")):
        git(clone, "switch", "-q", "-c", branch, base)
        edit(doc, lambda t, w=word: t.replace(line, f"{line} {w}", 1))
        git(clone, "commit", "-q", "-a", "-m", f"title {word}")
        git(clone, "switch", "-q", base)
    first = run_merge(clone, "a")
    assert first.returncode == 0, first.stdout + first.stderr
    head = git(clone, "rev-parse", "HEAD").stdout.strip()
    second = run_merge(clone, "b")
    assert second.returncode == 1, second.stdout + second.stderr
    assert "real conflict: djk/hand/AUFRUF.md" in second.stdout
    assert (clone / ".git" / "MERGE_HEAD").exists()
    assert git(clone, "rev-parse", "HEAD").stdout.strip() == head
    # a merge in progress is refused by the next call
    again = run_merge(clone, "b")
    assert again.returncode == 2 and "merge in progress" in (again.stdout + again.stderr)
