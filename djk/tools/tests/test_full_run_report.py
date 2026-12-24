"""The full-run marker: djk/tools/ci/full_run_report.py (write, last, coverage), parsed from the gate's SUMMARY.md."""
import os
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCRIPT = HERE.parent / "ci" / "full_run_report.py"
FIXTURE = HERE / "fixtures" / "full_run" / "summary_run743.md"

STAGES = ["pins", "sieve", "gate", "quiet", "slow"]
FLAKY_HEAD = "## Flaky (failed, then passed on the rerun; the gate does not fail for them, a test that shows up in 3 runs is the next thing to fix)"
SECTIONS = [
    ("not_run", "## Not run"),
    ("failing", "## Failing tests (gate)"),
    ("flaky", FLAKY_HEAD),
    ("quarantined", "## Quarantined failures (do not fail the gate)"),
    ("skipped_load", "## Skipped for load (the gate is not green while this list is not empty)"),
]


def run(*args, stdin=None):
    return subprocess.run([sys.executable, str(SCRIPT), *map(str, args)], input=stdin, capture_output=True, text=True)


def summary(rows, **sections):
    """A SUMMARY.md in the gate's shape. rows: (suite, exit) or (suite, exit, passed); sections: name -> list of suites (or raw lines for not_run)."""
    out = ["# Test run summary", "", "| suite | passed | failed | skipped | seconds | exit |", "|---|---:|---:|---:|---:|---:|"]
    for row in rows:
        name, code = row[0], row[1]
        passed = row[2] if len(row) > 2 else 10
        out.append(f"| {name} | {passed} | 0 | 1 | 7 | {code} |")
    out += ["", "Total: passed 1, failed 0, skipped 0.", ""]
    for key, heading in SECTIONS:
        names = sections.get(key)
        if names is None and key != "failing":
            continue
        out += [heading, ""]
        if not names:
            out.append("none")
        elif key == "not_run":
            out += [f"- {n}" for n in names]
        else:
            for n in names:
                out += [f"### {n}", "- some test"]
        out.append("")
    out += ["Result: GREEN", ""]
    return "\n".join(out)


def folders(tmp_path, gate_text, slow_text=None, rcs=None):
    gate = tmp_path / "gate"
    slow = tmp_path / "slow"
    stages = tmp_path / "stages"
    for d in (gate, slow, stages):
        d.mkdir(exist_ok=True)
    (gate / "SUMMARY.md").write_text(gate_text)
    if slow_text is not None:
        (slow / "SUMMARY.md").write_text(slow_text)
    all_rcs = {s: 0 for s in STAGES}
    all_rcs.update(rcs or {})
    for stage, rc in all_rcs.items():
        if rc is not None:
            (stages / f"{stage}.rc").write_text(f"{rc}\n")
    return gate, slow, stages


def write(tmp_path, gate_text, slow_text=None, rcs=None, sha="a" * 40, run_no=812, store=None):
    gate, slow, stages = folders(tmp_path, gate_text, slow_text, rcs)
    store = store or tmp_path / "store"
    res = run("write", "--gate", gate, "--slow", slow, "--stages", stages, "--run", run_no, "--sha", sha, "--store", store)
    return res, store


GREEN_SLOW = summary([("core-langsam", 0)], failing=[])


def test_write_all_green_gives_green_marker(tmp_path):
    gate_text = summary(
        [("core", 0), ("ui-seite", 0), ("ui-ruhig-1", 0), ("core-ruhig", 0)],
        failing=[], flaky=[], quarantined=[], skipped_load=[],
    )
    res, store = write(tmp_path, gate_text, GREEN_SLOW)
    assert res.returncode == 0, res.stderr
    lines = res.stdout.splitlines()
    assert re.match(r"^full-run 812 a{40} \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ GREEN$", lines[0])
    assert lines[1:6] == [f"stage {s} green" for s in STAGES]
    assert "suite gate core green passed=10 failed=0 skipped=1 seconds=7" in lines
    assert "suite quiet ui-ruhig-1 green passed=10 failed=0 skipped=1 seconds=7" in lines
    assert "suite quiet core-ruhig green passed=10 failed=0 skipped=1 seconds=7" in lines
    assert "suite slow core-langsam green passed=10 failed=0 skipped=1 seconds=7" in lines
    assert (store / ("a" * 40)).read_text() == res.stdout
    assert (store / ("a" * 40 + ".d") / "gate.md").read_text() == gate_text
    assert (store / ("a" * 40 + ".d") / "slow.md").read_text() == GREEN_SLOW


def test_slow_red_only_marks_slow_stage_red(tmp_path):
    gate_text = summary([("core", 0)], failing=[])
    slow_text = summary([("core-langsam", 1)], failing=["core-langsam"])
    res, _ = write(tmp_path, gate_text, slow_text, rcs={"slow": 1})
    assert res.returncode == 1
    lines = res.stdout.splitlines()
    assert lines[0].endswith(" RED")
    assert "stage slow red" in lines
    assert "stage gate green" in lines
    assert "suite slow core-langsam red passed=10 failed=0 skipped=1 seconds=7" in lines


def test_red_pins_makes_the_marker_red(tmp_path):
    res, _ = write(tmp_path, summary([("core", 0)], failing=[]), GREEN_SLOW, rcs={"pins": 1})
    assert res.returncode == 1
    lines = res.stdout.splitlines()
    assert lines[0].endswith(" RED")
    assert lines[1] == "stage pins red"
    assert "stage gate green" in lines


def test_missing_rc_is_not_run_and_rc_3_is_load_skipped(tmp_path):
    res, _ = write(tmp_path, summary([("core", 0)], failing=[]), GREEN_SLOW, rcs={"quiet": None, "gate": 3})
    assert res.returncode == 1
    lines = res.stdout.splitlines()
    assert lines[0].endswith(" RED")
    assert "stage quiet not-run" in lines
    assert "stage gate load-skipped" in lines


def test_crashed_suite_without_named_failure_is_red(tmp_path):
    gate_text = summary([("instruments", 101)], failing=[])
    gate_text = gate_text.replace("| instruments | 10 | 0 | 1 | 7 |", "| instruments | 0 | 0 | 0 | 12 |")
    res, _ = write(tmp_path, gate_text, GREEN_SLOW)
    assert "suite gate instruments red passed=0 failed=0 skipped=0 seconds=12" in res.stdout.splitlines()


def test_not_run_section(tmp_path):
    gate_text = summary(
        [("cues", 0)], not_run=["instruments: cargo not found", "cues: no node"], failing=[],
    )
    res, _ = write(tmp_path, gate_text, GREEN_SLOW)
    lines = res.stdout.splitlines()
    assert "missing instruments cargo not found" in lines
    assert not any(l.startswith("suite gate instruments") for l in lines)
    assert "suite gate cues not-run passed=10 failed=0 skipped=1 seconds=7" in lines
    assert not any(l.startswith("missing cues") for l in lines)


def test_flaky_quarantined_and_load_by_prefix(tmp_path):
    gate_text = summary(
        [("hand-1", 0), ("py-carla", 0), ("ui-seite", 0), ("core", 0)],
        failing=[], flaky=["hand-1"], quarantined=["py-carla"], skipped_load=["ui-seite"],
    )
    res, _ = write(tmp_path, gate_text, GREEN_SLOW)
    lines = res.stdout.splitlines()
    assert "suite gate hand-1 flaky passed=10 failed=0 skipped=1 seconds=7" in lines
    assert "suite gate py-carla quarantined passed=10 failed=0 skipped=1 seconds=7" in lines
    assert "suite gate ui-seite load-skipped passed=10 failed=0 skipped=1 seconds=7" in lines
    assert "suite gate core green passed=10 failed=0 skipped=1 seconds=7" in lines


def test_real_summary_of_run_743(tmp_path):
    res, _ = write(tmp_path, FIXTURE.read_text(), GREEN_SLOW, rcs={"gate": 1})
    assert res.returncode == 1
    lines = res.stdout.splitlines()
    assert lines[0].endswith(" RED")
    assert "suite gate instruments red passed=2716 failed=0 skipped=60 seconds=767" in lines
    assert any(l.startswith("suite quiet ui-ruhig-3 green") for l in lines)
    assert any(l.startswith("suite gate ui-seite green") for l in lines)
    assert any(l.startswith("suite quiet generator-ruhig green") for l in lines)
    suites = [l for l in lines if l.startswith("suite ")]
    assert len(suites) == 61
    for word in ("Selection", "ESKALATION", "Quiet"):
        assert not any(l.split()[2] == word for l in suites)
    assert not any(l.startswith("missing") for l in lines)


NAMES_743 = (
    "instruments py-workshop py-contract-1 core hand-1 hand-2 ui-seite ui-seriell-a ui-seriell-b ui-seriell-c ui-seriell-d ui-seriell-e "
    "ui-seriell-f ui-seriell-g ui-seriell-h ui-seriell-j ui-seriell-k ui-seriell-l ui-seriell-m py-tools-1 py-tools-2 py-tools-3 "
    "py-key_energy py-contract-2 py-sound start-sh generator conductor typen py-carla mock_core-1 mock_core-2 mock_core-3 py-starter "
    "cues cdj sendung core-hand core-dsp link previewer fallback py-bibliothek py-generator tools-node py-start loops py-testbench "
    "player_cli py-loops py-quellen py-vorbereitung py-structure_suggestion py-ablage py-inhalt py-hand_bruecke py-third_party "
    "core-ruhig ui-ruhig generator-ruhig"
).split()


def test_coverage_of_run_743_is_complete(tmp_path):
    res, _ = write(tmp_path, FIXTURE.read_text(), GREEN_SLOW, rcs={"gate": 1})
    liste = tmp_path / "liste.txt"
    names = NAMES_743 + ["core-langsam"]
    assert len(NAMES_743) == 60
    liste.write_text("\n".join(names) + "\n")
    cov = run("coverage", "--liste", liste, stdin=res.stdout)
    assert cov.stdout.splitlines()[0] == "unexplained 0", cov.stdout
    assert cov.returncode == 0


def test_coverage_names_the_unexplained(tmp_path):
    marker = (
        "full-run 1 " + "a" * 40 + " 2026-12-20T01:30:00Z GREEN\n"
        + "".join(f"stage {s} green\n" for s in STAGES)
        + "suite quiet ui-ruhig-1 green passed=1 failed=0 skipped=0 seconds=1\n"
        + "suite gate core green passed=1 failed=0 skipped=0 seconds=1\n"
    )
    liste = tmp_path / "liste.txt"
    liste.write_text("ui-ruhig\nui-seriell-g\npy-sound\ncore\n")
    cov = run("coverage", "--liste", liste, stdin=marker)
    assert cov.returncode == 1
    assert "unexplained 1" in cov.stdout.splitlines()
    assert "unexplained py-sound" in cov.stdout.splitlines()
    assert "unexplained ui-seriell-g" not in cov.stdout


def test_keeps_newest_20(tmp_path):
    store = tmp_path / "store"
    gate_text = summary([("core", 0)], failing=[])
    shas = [f"{i:040x}" for i in range(22)]
    for i, sha in enumerate(shas):
        res, _ = write(tmp_path, gate_text, GREEN_SLOW, sha=sha, run_no=i, store=store)
        assert res.returncode == 0, res.stderr
        os.utime(store / sha, (1_000_000 + i, 1_000_000 + i))
    markers = sorted(p.name for p in store.iterdir() if not p.name.endswith(".d"))
    folders_left = sorted(p.name for p in store.iterdir() if p.name.endswith(".d"))
    assert markers == sorted(shas[2:])
    assert folders_left == sorted(s + ".d" for s in shas[2:])


def _marker(sha, run_no, when, red_stage=None):
    lines = [f"full-run {run_no} {sha} {when.strftime('%Y-%m-%dT%H:%M:%SZ')} {'RED' if red_stage else 'GREEN'}"]
    lines += [f"stage {s} {'red' if s == red_stage else 'green'}" for s in STAGES]
    return "\n".join(lines) + "\n"


def test_last_prints_newest_and_warns_on_red(tmp_path):
    store = tmp_path / "store"
    store.mkdir()
    now = datetime.now(timezone.utc)
    old, new = "1" * 40, "2" * 40
    (store / old).write_text(_marker(old, 10, now - timedelta(days=3)))
    (store / new).write_text(_marker(new, 11, now - timedelta(hours=5, minutes=3), red_stage="slow"))
    os.utime(store / old, (1_000_000, 1_000_000))
    res = run("last", "--store", store)
    assert res.returncode == 0
    lines = res.stdout.splitlines()
    assert lines[0].startswith("last full run: run 11 " + "2" * 12)
    assert "RED (red stages: slow)" in lines[0]
    assert lines[0].endswith(" 5h ago")
    assert lines[1].startswith("::warning::")
    assert "run 11" in lines[1] and "slow" in lines[1]
    # a green newest marker: one line, age in days from 48 h on
    os.utime(store / new, (900_000, 900_000))
    res = run("last", "--store", store)
    assert res.returncode == 0
    assert len(res.stdout.splitlines()) == 1
    assert res.stdout.startswith("last full run: run 10 " + "1" * 12) and "GREEN" in res.stdout
    assert res.stdout.strip().endswith(" 3d ago")
    # empty and missing store
    empty = tmp_path / "empty"
    empty.mkdir()
    for s in (empty, tmp_path / "nope"):
        res = run("last", "--store", s)
        assert res.returncode == 0
        assert res.stdout.strip() == "last full run: none"
