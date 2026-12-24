"""Tests for djk/tools/map_check.py on synthetic strings (no repo access)."""
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import map_check  # noqa: E402


def row(directory, purpose="p", aliases="", contract="", tests="", state=""):
    return f"| `{directory}` | {purpose} | {aliases} | {contract} | {tests} | {state} |"


def rows_of(*lines):
    return map_check.parse_map("\n".join(lines) + "\n")


def test_missing_directory_is_a_finding():
    rows = rows_of(row("djk/a"))
    findings = map_check.check(rows, {"djk/a/x.py", "djk/b/y.py"}, set())
    assert len(findings) == 1
    assert "missing row for djk/b" in findings[0]


def test_root_files_of_djk_are_not_directories():
    rows = rows_of(row("djk/a"))
    tracked = {"djk/requirements.txt", "djk/a/x.py"}
    assert map_check.top_level_dirs(tracked) == {"djk/a"}
    assert map_check.check(rows, tracked, set()) == []


def test_stale_row_is_a_finding():
    rows = rows_of(row("djk/a"), row("djk/gone"))
    findings = map_check.check(rows, {"djk/a/x.py"}, set())
    assert len(findings) == 1
    assert "djk/gone" in findings[0]
    assert "no tracked file" in findings[0]


def test_duplicate_row_is_a_finding():
    rows = rows_of(row("djk/a"), row("djk/a/"))
    findings = map_check.check(rows, {"djk/a/x.py"}, set())
    assert len(findings) == 1
    assert "duplicate row for djk/a" in findings[0]


def test_dead_path_is_a_finding_and_suffixes_and_placeholders_are_not():
    contract = "`djk/a/x.py:12`, `djk/a/`, `djk/a/tests/<file>`, `djk/a/hand*.ts`, `docs/nope.md`"
    rows = rows_of(row("djk/a", contract=contract))
    findings = map_check.check(rows, {"djk/a/x.py", "djk/a/tests/t.py"}, set())
    assert len(findings) == 1
    assert "docs/nope.md" in findings[0]


def test_dead_path_in_the_state_cell_is_a_finding():
    rows = rows_of(row("djk/a", state="`docs/gone.md`"))
    findings = map_check.check(rows, {"djk/a/x.py"}, set())
    assert len(findings) == 1
    assert "docs/gone.md" in findings[0]


def test_suite_names_and_parts():
    suites = {"py-tools-1", "py-tools-2", "hand-1", "core", "ui-seriell-a"}
    tracked = {"djk/a/x.py"}

    def findings_for(tests):
        return map_check.check(rows_of(row("djk/a", tests=tests)), tracked, suites)

    assert findings_for("suite: py-tools, core · one file: `pytest x`") == []
    assert findings_for("suite: hand-1 · one file: `node x`") == []
    assert findings_for("suite: ui-seriell · one file: `node x`") == []
    assert findings_for("suite: none (no tests)") == []
    bad = findings_for("suite: nosuch · one file: `x`")
    assert len(bad) == 1
    assert "unknown suite nosuch" in bad[0]
    # a word suffix is not a part
    assert len(findings_for("suite: core-ruhig · one file: `x`")) == 1


def test_known_suite_helper():
    suites = {"py-tools-1", "core"}
    assert map_check.known_suite("py-tools", suites)
    assert map_check.known_suite("core", suites)
    assert not map_check.known_suite("py", suites)
    assert not map_check.known_suite("core-ruhig", suites)


def test_rows_outside_the_directory_table_are_ignored():
    text = "\n".join([
        "| Directory | Purpose | Aliases | Contract | Tests | State |",
        "|---|---|---|---|---|---|",
        row("djk/a"),
        "",
        "| Name | Note |",
        "|---|---|",
        "| Leitstand | x |",
        "",
        "```",
        "| `djk/zz` | x | | | | |",
        "```",
        "",
    ])
    rows = map_check.parse_map(text)
    assert [r.directory for r in rows] == ["djk/a"]


def test_parse_map_cells_and_line_numbers():
    text = "intro\n" + row("djk/a/", "Purpose", "alias", "`djk/a/c.md`", "suite: core", "`docs/s.md`") + "\n"
    (r,) = map_check.parse_map(text)
    assert r.directory == "djk/a"
    assert r.purpose == "Purpose"
    assert r.aliases == "alias"
    assert r.contract == "`djk/a/c.md`"
    assert r.tests == "suite: core"
    assert r.state == "`docs/s.md`"
    assert r.line == 2


def test_untracked_only_directory_is_not_demanded():
    # a build folder holds only untracked files, so it is not in the tracked set
    rows = rows_of(row("djk/a"))
    assert map_check.check(rows, {"djk/a/x.py"}, set()) == []


def test_cli_exits_2_without_map(tmp_path):
    script = Path(map_check.__file__)
    res = subprocess.run(
        [sys.executable, str(script), "--repo", str(tmp_path)],
        capture_output=True, text=True,
    )
    assert res.returncode == 2
    assert "map: cannot check:" in res.stdout
    assert "MAP.md" in res.stdout
