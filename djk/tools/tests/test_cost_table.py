"""Tests for djk/tools/cost_table.py: the markdown table of cost lane runs, on synthetic records only."""
import os
import subprocess
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import cost_table as ct  # noqa: E402


def rec(lane, rep, rc="0", median=100, p999=300, mx=500, over=0, under=0, locked=0, decks=4, emu=0,
        vor="0.40", nach="0.50"):
    r = {} if rc == "99" else {"lage": lane, "zyklen": 500, "median_us": median, "p99_us": p999 - 10, "p999_us": p999,
                               "max_us": mx, "over_budget": over, "keylock_underruns": under, "locked_bytes": locked,
                               "decks_real": decks, "stretchers_emulated": emu}
    return {"blk": 256, "cycles": 500, "lane": lane, "rep": rep, "arm": "a", "env": {}, "load_vor": vor,
            "load_nach": nach, "rc": rc, "r": r}


RECORDS = [
    rec("target", 1, median=900, p999=2000, mx=2500, over=2, under=1, locked=3 * 1024 * 1024 + 524288, decks=4, emu=0,
        nach="0.90"),
    rec("stretch1", 1, median=100, p999=300, mx=500, locked=1048576, decks=1, nach="0.41"),
    rec("stretch1", 2, rc="99", vor="2.10", nach="2.10"),
    rec("stretch1", 3, median=140, p999=400, mx=450, over=1, locked=2 * 1048576, decks=1, nach="0.60"),
    {"fertig": "12:00:00"},
]


def rows(text):
    lines = [line for line in text.splitlines() if line.startswith("|")]
    return [[c.strip() for c in line.strip("|").split("|")] for line in lines]


def test_row_order_known_lanes_first_then_unknown_alphabetically():
    recs = [rec(lane, 1) for lane in ("zeta", "target", "onset8", "stretch8", "stretch2", "strips8", "alpha", "strips4",
                                      "stretch1")]
    body = rows(ct.table(recs))[2:]
    assert [r[0] for r in body] == ["strips4", "strips8", "stretch1", "stretch2", "stretch8", "onset8", "target",
                                     "alpha", "zeta"]


def test_numbers_median_worst_sum_and_mib():
    body = {r[0]: r for r in rows(ct.table(RECORDS))[2:]}
    head = rows(ct.table(RECORDS))[0]
    s1 = dict(zip(head, body["stretch1"]))
    assert s1["runs"] == "3"
    assert s1["rc != 0"] == "1"
    assert s1["median us"] == "120"          # median of 100 and 140; the skipped run is not averaged
    assert s1["worst p99.9 us"] == "400"
    assert s1["worst max us"] == "500"
    assert s1["over budget"] == "1"
    assert s1["keylock underruns"] == "0"
    assert s1["locked MiB"] == "2.0"
    assert s1["decks real"] == "1"
    assert s1["max load after"] == "0.60"    # the skipped run's load 2.10 is not in the numbers
    tg = dict(zip(head, body["target"]))
    assert tg["locked MiB"] == "3.5"
    assert tg["keylock underruns"] == "1"
    assert tg["over budget"] == "2"


def test_skipped_run_counted_in_runs_and_rc_column_only():
    only_skipped = [rec("stretch4", 1, rc="99", vor="3.00", nach="3.00")]
    t = rows(ct.table(only_skipped))
    row = dict(zip(t[0], t[2]))
    assert row["runs"] == "1"
    assert row["rc != 0"] == "1"
    assert row["median us"] == "-"
    assert row["worst max us"] == "-"
    assert row["max load after"] == "-"


def test_fertig_record_is_skipped_and_empty_input_gives_header_only():
    t = rows(ct.table([{"fertig": "x"}]))
    assert len(t) == 2   # header and separator, no lane row
    assert "fertig" not in ct.table(RECORDS)


def test_locked_rounding_one_decimal():
    t = rows(ct.table([rec("stretch2", 1, locked=1572864 + 100000)]))   # 1.595 MiB
    assert dict(zip(t[0], t[2]))["locked MiB"] == "1.6"


def test_cli_prints_table(tmp_path):
    import json
    p = tmp_path / "runs.jsonl"
    p.write_text("\n".join(json.dumps(x) for x in RECORDS) + "\n")
    out = subprocess.run([sys.executable, os.path.join(os.path.dirname(ct.__file__), "cost_table.py"), str(p)],
                         capture_output=True, text=True, check=True).stdout
    assert out == ct.table(RECORDS) + "\n" or out == ct.table(RECORDS)
    assert out.index("stretch1") < out.index("target")
