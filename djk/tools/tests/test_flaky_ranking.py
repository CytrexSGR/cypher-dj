"""flaky_ranking.py: rank the tests of flaky-verlauf.txt by distinct runs in a time window."""
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

CI = Path(__file__).resolve().parents[1] / "ci"
sys.path.insert(0, str(CI))
import flaky_ranking as fr  # noqa: E402

UNTIL = datetime(2026, 12, 20, 12, 0, 0, tzinfo=timezone.utc)


def zeile(stamp, run, suite, test):
    return f"{stamp.strftime('%Y-%m-%dT%H:%M:%SZ')} {run}\t{suite}\t{test}\n"


def test_shards_of_one_serial_test_are_one_offender():
    lines = [zeile(UNTIL - timedelta(days=i), f"{i}-quick", f"ui-seriell-{s}", "the slip memory")
             for i, s in ((1, "j"), (2, "h"), (3, "k"))]
    entries, skipped = fr.parse(lines)
    offenders = fr.rank(entries, UNTIL)
    assert skipped == 0
    assert len(offenders) == 1
    assert offenders[0].suite == "ui-seriell"
    assert offenders[0].count == 3


def test_two_entries_in_one_run_count_once():
    t = UNTIL - timedelta(days=1)
    entries, _ = fr.parse([zeile(t, "734-full", "core", "test_a"), zeile(t, "734-full", "core", "test_a")])
    offenders = fr.rank(entries, UNTIL)
    assert [o.count for o in offenders] == [1]


def test_window_is_days_before_until():
    entries, _ = fr.parse([
        zeile(UNTIL - timedelta(days=15), "1-quick", "core", "test_a"),
        zeile(UNTIL - timedelta(days=13), "2-quick", "core", "test_a"),
    ])
    offenders = fr.rank(entries, UNTIL, days=14)
    assert [o.runs for o in offenders] == [["2-quick"]]


def test_malformed_lines_are_skipped_and_counted():
    entries, skipped = fr.parse(["", "no tabs", "2026-12-01T00:00:00Z x\tcore\t"])
    assert entries == [] and skipped == 3
    entries, skipped = fr.parse(["2026-12-01T00:00:00Z 7-quick\tcore\ttest_a\r\n"])
    assert skipped == 0
    assert (entries[0].run, entries[0].suite, entries[0].test) == ("7-quick", "core", "test_a")


def test_numbered_suites_are_normalised():
    assert fr.normalise_suite("ui-ruhig-3") == "ui-ruhig"
    assert fr.normalise_suite("py-tools-2") == "py-tools"
    assert fr.normalise_suite("core-ruhig") == "core-ruhig"
    assert fr.normalise_suite("ui-seriell-m") == "ui-seriell"
    assert fr.normalise_suite("hand-1") == "hand"


def test_top_includes_ties_at_the_cut(tmp_path):
    lines = []
    for test, n in (("t5", 5), ("t4", 4), ("t3a", 3), ("t3b", 3)):
        for i in range(n):
            lines.append(zeile(UNTIL - timedelta(days=1, hours=i), f"{test}-{i}", "core", test))
    hist = tmp_path / "verlauf.txt"
    hist.write_text("".join(lines))
    r = subprocess.run([sys.executable, str(CI / "flaky_ranking.py"), str(hist),
                        "--until", "2026-12-20T12:00:00Z", "--top", "3"],
                       capture_output=True, text=True)
    assert r.returncode == 0
    rows = [x.split("\t") for x in r.stdout.splitlines()]
    assert [x[0] for x in rows] == ["5", "4", "3", "3"]
    assert "skipped: 0" in r.stderr
