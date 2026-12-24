"""Tests for djk/tools/count_words_check.py: prose counts of the console are tied to the generated pult_tabelle values.

Every test builds a fake tree in tmp_path with its own pult_table.py, so no value of the real source is mirrored here."""
import subprocess
import sys
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import count_words_check as cw  # noqa: E402

REPO = TOOLS.parents[1]

FAKE_TABLE = "PLACES = 4\nPLAYERS = 3\nBUSSES = 5\nSTREAMS = 7\nHOST_STREAMS = [2, 3]\n"
DOC = "MAP.md"


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


def make_tree(tmp_path, docs, baseline=""):
    write(tmp_path / "djk/contract/pult_table.py", FAKE_TABLE)
    for rel, text in docs.items():
        write(tmp_path / rel, text)
    write(tmp_path / cw.BASELINE, "# comment head\n" + baseline)
    return tmp_path


def codes(findings):
    return [f.split(" ", 1)[0] for f in findings]


def test_exact_hit_passes(tmp_path):
    root = make_tree(tmp_path, {DOC: "The console has four places.\n"}, f"{DOC}\tfour places\tplaces\n")
    assert cw.check(root) == []


def test_key_with_a_different_source_value_gives_count(tmp_path):
    root = make_tree(tmp_path, {DOC: "The console has six places.\n"}, f"{DOC}\tsix places\tplaces\n")
    findings = cw.check(root)
    assert codes(findings) == ["COUNT"]
    assert f"{DOC} 'six places' says 6, pult.json places is 4" in findings[0]


def test_a_list_key_compares_the_length(tmp_path):
    root = make_tree(tmp_path, {DOC: "Two host streams play.\n"}, f"{DOC}\tTwo host streams\thost_streams\n")
    assert cw.check(root) == []


def test_digits_count_like_words(tmp_path):
    root = make_tree(tmp_path, {DOC: "It holds 5 busses.\n"}, f"{DOC}\t5 busses\tbusses\n")
    assert cw.check(root) == []


def test_new_prose_count_gives_new_with_its_line(tmp_path):
    root = make_tree(tmp_path, {DOC: "Intro.\nThe console has four places.\n"}, "")
    findings = cw.check(root)
    assert codes(findings) == ["NEW"]
    assert findings[0] == f"NEW {DOC}:2 'four places'"


def test_removed_prose_count_gives_gone(tmp_path):
    root = make_tree(tmp_path, {DOC: "No count here.\n"}, f"{DOC}\tfour places\tplaces\n")
    findings = cw.check(root)
    assert findings == [f"GONE {DOC} 'four places'"]


def test_equal_hits_are_a_multiset(tmp_path):
    text = "four places here.\nfour places there.\n"
    root = make_tree(tmp_path, {DOC: text}, f"{DOC}\tfour places\tplaces\n")
    assert codes(cw.check(root)) == ["NEW"]
    root = make_tree(tmp_path, {DOC: text}, f"{DOC}\tfour places\tplaces\n{DOC}\tfour places\tplaces\n")
    assert cw.check(root) == []


def test_none_lines_never_compare(tmp_path):
    root = make_tree(tmp_path, {DOC: "It plays nine streams of stems.\n"}, f"{DOC}\tnine streams\tnone:stems, not the console\n")
    assert cw.check(root) == []


def test_a_question_mark_key_is_a_finding(tmp_path):
    root = make_tree(tmp_path, {DOC: "four places\n"}, f"{DOC}\tfour places\t?\n")
    assert codes(cw.check(root)) == ["KEY"]


def test_an_unknown_key_is_a_finding(tmp_path):
    root = make_tree(tmp_path, {DOC: "four places\n"}, f"{DOC}\tfour places\tplaced\n")
    assert codes(cw.check(root)) == ["KEY"]


def test_paths_and_decimals_are_no_hits(tmp_path):
    text = "Strip deck/1 and bus/4 and fx/2 sends; version 1.10 streams; mix-4 places; 2026 places.\n"
    root = make_tree(tmp_path, {DOC: text}, "")
    assert cw.list_hits(root) == []
    assert cw.check(root) == []


def test_a_wrapped_phrase_is_one_hit_with_collapsed_blanks(tmp_path):
    root = make_tree(tmp_path, {DOC: "x\nFour DJ\nplaces A to D.\n"}, "")
    assert cw.list_hits(root) == [f"{DOC}\tFour DJ places\t?"]
    findings = cw.check(root)
    assert findings == [f"NEW {DOC}:2 'Four DJ places'"]


def test_only_the_document_set_is_read(tmp_path):
    docs = {
        "djk/hand/AUFRUF.md": "four places\n",
        "djk/hand/hand_x.ts": "// four places\n",
        "djk/hand/tests/hand_x.test.ts": "// four places\n",
        "docs/architecture/INTERFACES.md": "four places\n",
        "docs/veroeffentlichung/public/README.md": "four places\n",
        "docs/veroeffentlichung/public/docs/a/b.md": "four places\n",
        "docs/veroeffentlichung/public/skills/s/references/c.md": "four places\n",
        "docs/architecture/ARCHITECTURE.md": "four places\n",
        "djk/core/src/x.cpp": "// four places\n",
    }
    root = make_tree(tmp_path, docs, "")
    listed = sorted(line.split("\t")[0] for line in cw.list_hits(root))
    assert listed == ["djk/hand/AUFRUF.md", "djk/hand/hand_x.ts", "docs/architecture/INTERFACES.md",
                      "docs/veroeffentlichung/public/README.md", "docs/veroeffentlichung/public/docs/a/b.md",
                      "docs/veroeffentlichung/public/skills/s/references/c.md"]


def test_git_trees_read_tracked_files_only(tmp_path):
    root = make_tree(tmp_path, {DOC: "four places\n", "docs/architecture/INTERFACES.md": "five busses\n"}, "")
    subprocess.run(["git", "init", "-q"], cwd=root, check=True)
    subprocess.run(["git", "add", DOC], cwd=root, check=True)
    assert [line.split("\t")[0] for line in cw.list_hits(root)] == [DOC]


def test_cli_modes(tmp_path):
    root = make_tree(tmp_path, {DOC: "four places\n"}, "")
    run = lambda *a: subprocess.run([sys.executable, str(TOOLS / "count_words_check.py"), "--root", str(root), *a], capture_output=True, text=True)
    out = run()
    assert out.returncode == 1 and f"NEW {DOC}:1 'four places'" in out.stdout
    assert run("--list").stdout == f"{DOC}\tfour places\t?\n"
    write(root / cw.BASELINE, f"# head\n{DOC}\tfour places\tplaces\n")
    out = run()
    assert out.returncode == 0 and out.stdout == "count_words_check: ok\n"


def test_the_real_tree_is_ok():
    assert cw.check(REPO) == []
