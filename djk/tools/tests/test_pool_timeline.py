"""Tests for djk/tools/ci/pool_timeline.py: pool end, suite slowdown and new flaky tests of a gate result folder."""
import importlib.util
import subprocess
import sys
from pathlib import Path

TOOL = Path(__file__).resolve().parents[1] / "ci" / "pool_timeline.py"


def _load():
    spec = importlib.util.spec_from_file_location("pool_timeline", TOOL)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _cli(*args):
    return subprocess.run([sys.executable, str(TOOL), *map(str, args)], capture_output=True, text=True, timeout=30)


def _meta(folder, name, **fields):
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{name}.meta").write_text("".join(f"{k}={v}\n" for k, v in fields.items()))


def _two_suites(folder):
    _meta(folder, "a", start=100, seconds=50, exit=0)
    _meta(folder, "b", start=120, seconds=100, exit=0)


def test_pool_end_is_latest_end_minus_earliest_start(tmp_path):
    pt = _load()
    _two_suites(tmp_path)
    assert pt.pool_end(pt.read_metas(tmp_path)) == 120


def test_subfolders_are_not_part_of_the_pool(tmp_path):
    pt = _load()
    _two_suites(tmp_path)
    _meta(tmp_path / "rerun", "c", start=1000, seconds=999)
    _meta(tmp_path / "ruhig-1", "d", start=1000, seconds=999)
    metas = pt.read_metas(tmp_path)
    assert sorted(metas) == ["a", "b"]
    assert pt.pool_end(metas) == 120


def test_flat_file_reads_like_a_folder(tmp_path):
    pt = _load()
    flat = tmp_path / "meta.txt"
    flat.write_text("a seconds=50 start=100 \nb seconds=100 start=120\n\nruhig-1.out\n")
    metas = pt.read_metas(flat)
    assert pt.pool_end(metas) == 120
    assert metas["ruhig-1.out"] == {}
    res = _cli(flat)
    assert res.returncode == 0, res.stderr
    assert "pool end: 120 s" in res.stdout
    assert "suites without start: ruhig-1.out" in res.stdout


def test_flat_file_ignores_words_without_equals_and_non_integer_values(tmp_path):
    pt = _load()
    flat = tmp_path / "meta.txt"
    flat.write_text("a kind=node seconds=5 start=10 junk\n")
    assert pt.read_metas(flat) == {"a": {"seconds": 5, "start": 10}}


def test_a_meta_without_start_is_reported_and_left_out(tmp_path):
    pt = _load()
    _two_suites(tmp_path)
    _meta(tmp_path, "c", seconds=5, exit=0)
    assert pt.pool_end(pt.read_metas(tmp_path)) == 120
    res = _cli(tmp_path)
    assert res.returncode == 0, res.stderr
    assert "suites without start: c" in res.stdout


def test_an_empty_folder_exits_2(tmp_path):
    res = _cli(tmp_path)
    assert res.returncode == 2
    assert res.stderr.strip()
    assert "Traceback" not in res.stderr


def test_slower_suites_uses_the_slower_baseline_and_a_floor():
    pt = _load()
    baselines = [{"x": {"seconds": 100}, "y": {"seconds": 1}, "z": {"seconds": 70}}, {"x": {"seconds": 90}, "z": {"seconds": 80}}]

    def run(x, y, z):
        return {"x": {"seconds": x}, "y": {"seconds": y}, "z": {"seconds": z}}

    assert pt.slower_suites(run(120, 3, 100), baselines) == []
    assert pt.slower_suites(run(126, 3, 100), baselines) == [("x", 126, 100)]


def test_cli_exit_1_on_a_slower_suite(tmp_path):
    run, base = tmp_path / "run", tmp_path / "base"
    _meta(run, "x", start=1, seconds=200)
    _meta(base, "x", start=1, seconds=100)
    res = _cli(run, "--baseline", base)
    assert res.returncode == 1, res.stderr
    assert "slower: x 200 s vs 100 s (+100 %)" in res.stdout


def _flaky_fixture(tmp_path):
    run = tmp_path / "run"
    _meta(run, "a", start=1797735600, seconds=10)  # 2026-12-20T03:00:00Z
    (run / "flaky.txt").write_text("core-ruhig\ttest_arr_spur_pool\nui-seite\ttests/neu.test.mjs\nsendung\tt_old\n")
    history = tmp_path / "flaky-verlauf.txt"
    history.write_text(
        "2026-12-15T10:00:00Z 700-quick\tcore-ruhig\ttest_arr_spur_pool\n"
        "2026-11-01T10:00:00Z 500-quick\tsendung\tt_old\n"
        "2026-12-20T03:30:00Z 750-quick\tui-seite\ttests/neu.test.mjs\n"
        "garbage\n"
    )
    return run, history


def test_new_flaky_ignores_tests_flaky_in_the_14_days_before(tmp_path):
    pt = _load()
    run, history = _flaky_fixture(tmp_path)
    assert pt.new_flaky(run, history, 1797735600) == [("sendung", "t_old"), ("ui-seite", "tests/neu.test.mjs")]
    res = _cli(run, "--flaky-history", history)
    assert res.returncode == 1, res.stderr
    assert "new flaky: sendung t_old" in res.stdout
    assert "new flaky: ui-seite tests/neu.test.mjs" in res.stdout
    assert "test_arr_spur_pool" not in res.stdout


def test_no_flaky_file_means_no_new_flaky(tmp_path):
    pt = _load()
    run = tmp_path / "run"
    _meta(run, "a", start=1797735600, seconds=10)
    history = tmp_path / "h.txt"
    history.write_text("")
    assert pt.new_flaky(run, history, 1797735600) == []
    res = _cli(run, "--flaky-history", history)
    assert res.returncode == 0, res.stderr


def test_flat_file_with_flaky_history_exits_2(tmp_path):
    flat = tmp_path / "meta.txt"
    flat.write_text("a seconds=5 start=10\n")
    history = tmp_path / "h.txt"
    history.write_text("")
    res = _cli(flat, "--flaky-history", history)
    assert res.returncode == 2
    assert "Traceback" not in res.stderr


def test_survey_numbers_reproduce_1799(tmp_path):
    pt = _load()
    flat = tmp_path / "meta734.txt"
    flat.write_text("instruments seconds=818 start=1000\npy-workshop seconds=778 start=1000\n"
                    "core seconds=413 start=1778\nui-seite seconds=608 start=2191\n")
    assert pt.pool_end(pt.read_metas(flat)) == 1799
