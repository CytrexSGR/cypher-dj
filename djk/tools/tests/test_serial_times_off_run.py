"""serial_times_off_run.py: seconds per serial page test file from the TAP logs of the ui-seriell shards."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import alles_verteilen as av  # noqa: E402
import serial_times_off_run as sz  # noqa: E402

A = "import test from 'node:test';\ntest('alpha one', () => {});\ntest(`alpha template ${1}`, () => {});\n"
B = "import test from 'node:test';\ntest('beta one', () => {});\ntest('beta two', () => {});\n"
C = "import test from 'node:test';\ntest('gamma one', () => {});\n"


def tap(*eintraege):
    return "TAP version 13\n" + "".join(f"# Subtest: {t}\nok {i} - {t}\n  ---\n  duration_ms: {ms}\n  type: 'test'\n  ...\n" for i, (t, ms) in enumerate(eintraege, 1))


def baue(tmp_path, laeufe):
    tests = tmp_path / "tests"
    tests.mkdir()
    for n, text in (("a.test.mjs", A), ("b.test.mjs", B), ("c.test.mjs", C)):
        (tests / n).write_text(text)
    (tests / "serial.txt").write_text("a.test.mjs\nb.test.mjs\nc.test.mjs\n")
    (tests / "ruhig.txt").write_text("")
    dirs = []
    for i, shards in enumerate(laeufe):
        d = tmp_path / f"lauf{i}"
        d.mkdir()
        for buchstabe, text in shards.items():
            (d / f"ui-seriell-{buchstabe}.log").write_text(text)
        dirs.append(str(d))
    return tests, dirs


def lauf_ok(a=2000, b=3000):
    return {"a": tap(("alpha one", a), ("alpha template 7", a)) + tap(("beta one", b), ("beta two", b)), "b": tap(("gamma one", 500))}


def test_seconds_are_summed_per_file_by_title_exact_and_template(tmp_path):
    tests, dirs = baue(tmp_path, [lauf_ok()])
    out = tmp_path / "z.txt"
    assert sz.main(["--tests", str(tests), "--out", str(out), "--plan-zeiten", str(out), *dirs]) == 0
    z = av.lies_zeiten(out)
    assert z == {"a.test.mjs": 4.0, "b.test.mjs": 6.0, "c.test.mjs": 0.5}


def test_median_over_runs_and_timeout_run_does_not_count(tmp_path):
    timeout = {"a": tap(("alpha one", 1000), ("alpha template 7", 1000), ("tests/b.test.mjs", 600073.1)), "b": tap(("gamma one", 500))}
    tests, dirs = baue(tmp_path, [lauf_ok(1000, 3000), lauf_ok(3000, 5000), timeout])
    out = tmp_path / "z.txt"
    sz.main(["--tests", str(tests), "--out", str(out), "--plan-zeiten", str(out), *dirs])
    z = av.lies_zeiten(out)
    assert z["b.test.mjs"] == 8.0  # median of 6 s and 10 s; the 600 s run is ignored
    assert z["a.test.mjs"] == 2.0  # runs: 2 s, 6 s, 2 s


def test_file_with_timeout_in_every_run_keeps_the_alt_value_else_60(tmp_path):
    timeout = {"a": tap(("alpha one", 1000), ("alpha template 7", 1000), ("tests/b.test.mjs", 600000.0)), "b": tap(("gamma one", 500))}
    tests, dirs = baue(tmp_path, [timeout])
    alt = tmp_path / "alt.txt"
    alt.write_text("33.0 b.test.mjs\n")
    out = tmp_path / "z.txt"
    sz.main(["--tests", str(tests), "--out", str(out), "--alt", str(alt), "--plan-zeiten", str(alt), *dirs])
    assert av.lies_zeiten(out)["b.test.mjs"] == 33.0
    out2 = tmp_path / "z2.txt"
    sz.main(["--tests", str(tests), "--out", str(out2), "--alt", str(tmp_path / "none.txt"), "--plan-zeiten", str(alt), *dirs])
    assert av.lies_zeiten(out2)["b.test.mjs"] == sz.TIMEOUT_ERSATZ_S


def test_a_file_the_logs_do_not_show_keeps_its_alt_value(tmp_path):
    tests, dirs = baue(tmp_path, [{"a": tap(("alpha one", 1000))}])
    alt = tmp_path / "alt.txt"
    alt.write_text("12.0 c.test.mjs\n")
    out = tmp_path / "z.txt"
    sz.main(["--tests", str(tests), "--out", str(out), "--alt", str(alt), "--plan-zeiten", str(alt), *dirs])
    z = av.lies_zeiten(out)
    assert z["c.test.mjs"] == 12.0 and z["a.test.mjs"] == 1.0 and "b.test.mjs" not in z


def test_single_log_file_is_accepted_and_the_header_is_a_comment(tmp_path):
    tests, dirs = baue(tmp_path, [lauf_ok()])
    out = tmp_path / "z.txt"
    sz.main(["--tests", str(tests), "--out", str(out), "--plan-zeiten", str(out), os.path.join(dirs[0], "ui-seriell-b.log")])
    assert av.lies_zeiten(out) == {"c.test.mjs": 0.5}
    assert out.read_text().startswith("# ")


def test_complete_adds_new_serial_files_strikes_gone_ones_and_leaves_the_rest_alone(tmp_path, capsys):
    tests, _ = baue(tmp_path, [])
    table = tmp_path / "z.txt"
    table.write_text("# head line\n\n7.5 b.test.mjs\n3.0 old.test.mjs\n")
    args = ["--tests", str(tests), "--out", str(table)]
    assert sz.main([*args, "--check"]) == 1
    assert "missing: a.test.mjs" in (out := capsys.readouterr().out) and "old.test.mjs" in out
    assert table.read_text().startswith("# head line\n\n7.5 b.test.mjs\n3.0 old"), "--check writes nothing"
    assert sz.main([*args, "--complete"]) == 0
    assert table.read_text() == "# head line\n\n7.5 b.test.mjs\n5.0 a.test.mjs\n5.0 c.test.mjs\n"
    assert sz.main([*args, "--check"]) == 0


def test_the_committed_table_covers_every_serial_file_and_balances_the_shards():
    tests = av.TESTS
    serial = av.ohne_ruhig(av.lies_serial(tests / "serial.txt"), tests / "ruhig.txt")
    z = av.lies_zeiten(tests / "serial_zeiten.txt")
    assert [f for f in serial if f not in z] == [], "[pin] run djk/tools/pins_follow_up.sh (serial_times_off_run.py --complete)"
    v = av.verteile(serial, z, av.SHARD_BUCHSTABEN, av.lies_fest(tests / "serial_instanz.txt"))
    summen = av.shard_summen(v, z).values()
    assert max(summen) / min(summen) <= 1.25
