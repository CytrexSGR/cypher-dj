"""count_probe.py: classification of probe output into tripwire names, compare semantics, tree refusals, the command list and the registry."""
import json
import os
import re
import sys
from pathlib import Path

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import count_probe as cp  # noqa: E402

REGISTRY = json.loads((Path(cp.__file__).parent / "count_probe" / "tripwires.json").read_text(encoding="utf-8"))
ENTRIES = REGISTRY["tripwires"]
FORBIDDEN = ("gast_", "vmlib", "pactl", "djk-start", "djk-stop", "cypher-dj", "ctest")
FORBIDDEN_RE = re.compile(r"pruefe_[A-Za-z0-9_]*\.sh")


def by_name(name):
    return next(e for e in ENTRIES if e["name"] == name)


def names_of(lines, kind="text"):
    return cp.classify_lines(lines, ENTRIES, kind)


# ---- registry ----

def test_registry_format_and_fields():
    assert REGISTRY["format"] == "count-probe-tripwires/1"
    for e in ENTRIES:
        assert {"name", "stage", "kind", "pattern", "protects"} <= set(e), e
        assert e["stage"] in ("cheap", "core"), e["name"]
        assert e["kind"] in ("text", "pytest", "typen"), e["name"]
        assert e["protects"].strip() and e["name"] == e["name"].lower() and re.fullmatch(r"[a-z0-9-]+", e["name"]), e["name"]
        re.compile(e["pattern"])


def test_registry_names_are_unique_and_complete():
    names = [e["name"] for e in ENTRIES]
    assert len(names) == len(set(names))
    wanted = {"regler-table-channels", "regler-table-capacity", "regler-strip-order", "state-file-layout", "state-file-size", "envelope-ring",
              "mixer-send-names", "dsp-sends", "key-table", "arr-returns", "regler-table-streams-kern", "regler-table-tracks-arr",
              "hand-player-codes", "player-keylock-mask", "stellwerk-stems", "mask-width", "input-pairs", "project-format-3-places",
              "container-stand", "generator-validator", "schema-regler-pfad", "key-rules", "name-lists", "attrappe-send-rows", "regler-zeilen-zug"}
    assert wanted <= set(names), wanted - set(names)


def test_registry_patterns_fit_the_message_of_each_guard():
    """One sample per guard, copied from the product text the guard prints."""
    samples = {
        "regler-table-channels": "ReglerTabelle: more than 64 channels, deck/1/x dropped",
        "regler-table-capacity": "ReglerTabelle: mehr als 26624 Regler, deck/1/x verworfen",
        "regler-strip-order": "static assertion failed: pult.json mix_index: the strips are the places, then the busses",
        "state-file-layout": "error: static assertion failed: the sections in front of the table did not move",
        "state-file-size": 'error: static assertion failed: "Echtzeit-Fach"',
        "envelope-ring": "static assertion failed: envelope ring v1 (hulls.h): 16 main and 1 extension channels",
        "mixer-send-names": "mixer: fx/9/rueckweg names no send of pult.json sends",
        "dsp-sends": "static assertion failed: pult.json sends: dsp channel_strip.h kAnzahlSends and the Regler enum send_1..send_N follow by hand",
        "key-table": "static assertion failed: pult.json: the key table is the places, then the streams",
        "arr-returns": "static assertion failed: return slots and return controls must be the same number (1.10 slice 3)",
        "regler-table-streams-kern": "static assertion failed: one knob row per stream",
        "regler-table-tracks-arr": "static assertion failed: track slots and track rows must be the same number (E3)",
        "hand-player-codes": "static assertion failed: led_kern_eigen: deck<n>_roll is coded as 10 + player (pult.json players)",
        "player-keylock-mask": "static assertion failed: pult.json masks.player_keylock: knopf_offen holds one bit per player",
        "stellwerk-stems": "static assertion failed: signalbox.h stems_: one slot per player of pult.json, index 1..n",
        "mask-width": "static assertion failed: pult.json masks.connection: inputs.audio_pairs does not fit the word",
        "input-pairs": "static assertion failed: the level names follow pult.json inputs.audio_pairs",
        "container-stand": "static assertion failed: net.h container_stand_: one input art per place of pult.json container",
        "generator-validator": "pult.json: probe: cannot grow places (KeyError: 'x')",
        "schema-regler-pfad": "djk/contract/schema/regler.json: regler_pfad lacks deck/[1-5] (hand-written until train F; edit it by hand)",
        "key-rules": "dj pad: the rules cover 4 places, the source names 5",
        "name-lists": "ROT: Ausnahme veraltet (tritt nicht mehr auf, streichen): x",
        "regler-zeilen-zug": "E         Error: controls_lines.ts ZUG: send rows 1, 2, 3, 4, the console source has the sends 1, 2, 3, 4, 5 (djk/contract/pult.json)",
        "attrappe-send-rows": "E   RuntimeError: _VORGABE_SUFFIX: send rows [a], the console source has the sends [b] (djk/contract/pult.json)",
    }
    for name, line in samples.items():
        assert names_of([line]) == {name}, (name, line)


# ---- classification ----

def test_self_naming_tripwire_line():
    assert names_of(["static assertion failed: tripwire fx3-send-bus: the FX3 bus is stream send 0"]) == {"fx3-send-bus"}


def test_self_naming_closing_pin():
    assert names_of(["Failure: closing pin: places == 4"]) == {"closing-value-pins"}


def test_self_naming_pytest_failed_line():
    assert names_of(["FAILED djk/contract/tests/test_pult_today.py::test_places - assert 5 == 4"], "pytest") == {"pytest:test_pult_today.py::test_places"}


def test_self_naming_typen_excess():
    assert names_of(["  project/x.ts TS2322: 0 -> 1"], "typen") == {"typen:project/x.ts:TS2322"}


def test_typen_registry_entry_wins_over_the_generic_name():
    assert names_of(["  project/model_types.ts TS2322: 0 -> 1"], "typen") == {"project-format-3-places"}


def test_self_naming_hub_error_in_conductor_only():
    got = cp.hub_names(["src/a.ts(3,4): error TS2345: x", "../ui/b.ts(1,1): error TS2322: y"], {})
    assert got == {"hub-typen:src/a.ts:TS2345"}
    assert cp.hub_names(["src/a.ts(3,4): error TS2345: x"], {("src/a.ts", "TS2345"): 1}) == set()
    assert cp.hub_names(["src/a.ts(3,4): error TS2345: x", "src/a.ts(9,9): error TS2345: x"], {("src/a.ts", "TS2345"): 1}) == {"hub-typen:src/a.ts:TS2345"}


def test_self_naming_count_words_line():
    assert names_of(["COUNT docs/x.md:3 'eight places' places"], "text") == {"count-words:places"}


def test_count_words_name_carries_the_entity_of_the_line():
    line = "COUNT docs/x.md 'four sends' says 4, pult.json sends is 5"
    assert names_of([line], "text") == {"count-words:sends"}
    assert names_of([line.replace("sends", "streams")], "text") == {"count-words:streams"}


def test_generator_validator_names_only_the_generator_steps():
    """A fixture test that grows the source in a pytest traceback must not read as 'the validator guards this growth'."""
    trace = ["E           erzeuge_pult_source.PultFehler: container: duplicate id"]
    assert cp.classify_lines(trace, ENTRIES, "pytest", step="contract-tests") == set()
    assert cp.classify_lines(trace, ENTRIES, "text", step="generate") == {"generator-validator"}
    assert cp.classify_lines(["pult.json: probe: cannot grow places (KeyError: 'x')"], ENTRIES, "text", step="probe") == {"generator-validator"}


def test_the_zug_throw_names_itself_in_the_contract_tests_step():
    lines = ["E         Error: controls_lines.ts ZUG: send rows 1, 2, 3, 4, the console source has the sends 1, 2, 3, 4, 5 (djk/contract/pult.json)"]
    assert cp.classify_lines(lines, ENTRIES, "pytest", step="contract-tests") == {"regler-zeilen-zug"}


def test_a_collection_error_of_the_attrappe_guard_is_named_and_does_not_end_the_run():
    """The guard raises on import, so pytest reports a collection error: the step must keep running the other files and still name it."""
    step = next(s for s in cp.CHECK_STEPS if s.name == "contract-tests")
    assert "--continue-on-collection-errors" in step.argv
    lines = ["E   RuntimeError: _VORGABE_SUFFIX: send rows [a], the console source has the sends [b] (djk/contract/pult.json)",
             "Interrupted: 1 error during collection"]
    names, unnamed = cp.classify_step("contract-tests", 2, lines, ENTRIES, "pytest")
    assert names == {"attrappe-send-rows"} and unnamed == []


def test_a_line_without_a_rule_names_nothing():
    assert names_of(["everything is fine", "ERGEBNIS: GRUEN"]) == set()


def test_a_failing_step_without_a_name_lands_in_unnamed(tmp_path):
    names, unnamed = cp.classify_step("step-x", 1, ["boom"] + [f"line {i}" for i in range(40)], ENTRIES, "text")
    assert names == set() and unnamed[0] == "step-x" and len(unnamed) == 1 + 20 and unnamed[1] == "boom"
    names, unnamed = cp.classify_step("step-x", 1, ["tripwire a-b: c"], ENTRIES, "text")
    assert names == {"a-b"} and unnamed == []
    names, unnamed = cp.classify_step("step-x", 0, ["noise"], ENTRIES, "text")
    assert names == set() and unnamed == []


def test_typen_step_passes_on_none_above_the_base():
    ok = ["type check ok: 306 errors in 20 files, none above the base"]
    assert cp.typen_lines(ok) == []
    bad = ["new type errors:", "  a/b.ts TS2322: 0 -> 1", "  a/c.ts TS2345: 2 -> 3"]
    assert cp.typen_lines(bad) == ["a/b.ts TS2322: 0 -> 1", "a/c.ts TS2345: 2 -> 3"]


# ---- compare ----

def write_result(out, stage, names, unnamed=""):
    out.mkdir(parents=True, exist_ok=True)
    (out / f"{stage}.txt").write_text("".join(n + "\n" for n in names), encoding="utf-8")
    (out / "unnamed.txt").write_text(unnamed, encoding="utf-8")


def run_compare(tmp_path, capsys, expected, names, unnamed="", stage="cheap"):
    expect = tmp_path / "expect"
    expect.mkdir(exist_ok=True)
    if expected is not None:
        (expect / f"places.{stage}.txt").write_text(expected, encoding="utf-8")
    out = tmp_path / "res"
    write_result(out, stage, names, unnamed)
    code = cp.main(["compare", "--out", str(out), "--entity", "places", "--stage", stage, "--expect-dir", str(expect)])
    return code, capsys.readouterr().out


def test_compare_equal_is_green_and_comments_are_skipped(tmp_path, capsys):
    code, out = run_compare(tmp_path, capsys, "# recorded\nb\n\na\n", ["a", "b"])
    assert code == 0 and "UNEXPECTED" not in out and "MISSING" not in out


def test_compare_reports_unexpected_and_missing(tmp_path, capsys):
    code, out = run_compare(tmp_path, capsys, "a\nb\n", ["a", "c"])
    assert code == 1
    assert "UNEXPECTED c" in out and "MISSING b" in out


def test_compare_reports_unnamed_steps_of_the_stage_only(tmp_path, capsys):
    unnamed = "step cheap:pytest\n  boom\nstep core:build\n  other\n"
    code, out = run_compare(tmp_path, capsys, "a\n", ["a"], unnamed)
    assert code == 1 and "UNNAMED cheap:pytest" in out and "core:build" not in out


def test_compare_without_an_expectation_exits_3(tmp_path, capsys):
    code, out = run_compare(tmp_path, capsys, None, ["a"])
    assert code == 3 and "NO EXPECTATION places.cheap" in out


# ---- trees ----

def test_prepare_refuses_a_non_empty_folder(tmp_path, capsys):
    tree = tmp_path / "tree"
    tree.mkdir()
    (tree / "x").write_text("1", encoding="utf-8")
    assert cp.main(["prepare", "--tree", str(tree), "--checkout", str(tmp_path)]) == 2
    assert (tree / "x").read_text(encoding="utf-8") == "1"


def test_cheap_and_core_refuse_a_folder_without_the_mark(tmp_path, capsys):
    tree = tmp_path / "tree"
    tree.mkdir()
    assert cp.main(["cheap", "--tree", str(tree), "--entity", "places", "--out", str(tmp_path / "r")]) == 2
    assert cp.MARK in capsys.readouterr().err
    assert cp.main(["core", "--tree", str(tree), "--out", str(tmp_path / "r"), "--build", str(tmp_path / "b")]) == 2
    assert cp.MARK in capsys.readouterr().err
    assert not (tmp_path / "r").exists() and not (tmp_path / "b").exists()


def test_cheap_refuses_an_entity_outside_the_six(tmp_path, capsys):
    tree = tmp_path / "tree"
    tree.mkdir()
    (tree / cp.MARK).write_text(json.dumps({"commit": "x", "entity": None}), encoding="utf-8")
    assert cp.main(["cheap", "--tree", str(tree), "--entity", "decks", "--out", str(tmp_path / "r")]) == 2
    assert "decks" in capsys.readouterr().err


def test_core_needs_a_cheap_run_first(tmp_path, capsys):
    tree = tmp_path / "tree"
    tree.mkdir()
    (tree / cp.MARK).write_text(json.dumps({"commit": "x", "entity": None}), encoding="utf-8")
    assert cp.main(["core", "--tree", str(tree), "--out", str(tmp_path / "r"), "--build", str(tmp_path / "b")]) == 2
    assert "cheap" in capsys.readouterr().err


def test_cheap_runs_the_steps_names_and_marks_the_tree(tmp_path, monkeypatch, capsys):
    tree = tmp_path / "tree"
    tree.mkdir()
    (tree / cp.MARK).write_text(json.dumps({"commit": "x", "entity": None}), encoding="utf-8")
    py = sys.executable
    fake_probe = [py, "-c", "import pathlib; d = pathlib.Path('.probe'); d.mkdir(); (d / 'pult.json').write_text('{}')"]
    monkeypatch.setattr(cp, "SETUP_STEPS", [cp.Step("probe", fake_probe, ".", "text")])
    monkeypatch.setattr(cp, "COPY_PROBE", (".probe/pult.json", "pult_copy.json"))
    monkeypatch.setattr(cp, "HUB_STEP", cp.Step("hub", [py, "-c", "import os; os.path.exists('pult_copy.json') and print('src/a.ts(1,1): error TS2345: x')"], ".", "hub"))
    monkeypatch.setattr(cp, "CHECK_STEPS", [
        cp.Step("regler", [py, "-c", "import sys; print('tripwire fx3-send-bus: x'); sys.exit(1)"], ".", "text"),
        cp.Step("silent", [py, "-c", "import sys; print('boom'); sys.exit(1)"], ".", "text"),
        cp.Step("fine", [py, "-c", "print('ok')"], ".", "text"),
        cp.HUB_STEP])
    res = tmp_path / "res"
    assert cp.main(["cheap", "--tree", str(tree), "--entity", "busses", "--out", str(res)]) == 0
    assert (res / "cheap.txt").read_text(encoding="utf-8") == "fx3-send-bus\nhub-typen:src/a.ts:TS2345\n"
    assert "step cheap:silent" in (res / "unnamed.txt").read_text(encoding="utf-8")
    assert (tree / "pult_copy.json").exists() and (res / "regler.log").exists() and (res / "hub_base.txt").exists()
    assert json.loads((tree / cp.MARK).read_text(encoding="utf-8"))["entity"] == "busses"
    assert cp.main(["cheap", "--tree", str(tree), "--entity", "sends", "--out", str(res)]) == 2


def fake_tree(tmp_path):
    tree = tmp_path / "tree"
    tree.mkdir()
    (tree / cp.MARK).write_text(json.dumps({"commit": "x", "entity": None}), encoding="utf-8")
    return tree


def test_cheap_target_needs_a_source_and_a_source_needs_target(tmp_path, capsys):
    tree = fake_tree(tmp_path)
    src = tmp_path / "t.json"
    src.write_text("{}", encoding="utf-8")
    assert cp.main(["cheap", "--tree", str(tree), "--entity", "target", "--out", str(tmp_path / "r")]) == 2
    assert "--source" in capsys.readouterr().err
    assert cp.main(["cheap", "--tree", str(tree), "--entity", "places", "--source", str(src), "--out", str(tmp_path / "r")]) == 2
    assert "target" in capsys.readouterr().err
    assert cp.main(["cheap", "--tree", str(tree), "--entity", "target", "--source", str(tmp_path / "none.json"), "--out", str(tmp_path / "r")]) == 2
    assert "none.json" in capsys.readouterr().err


def test_cheap_source_becomes_the_probe_source(tmp_path, monkeypatch):
    tree = fake_tree(tmp_path)
    src = tmp_path / "t.json"
    src.write_text('{"marker": 7}', encoding="utf-8")
    monkeypatch.setattr(cp, "SETUP_STEPS", [cp.Step("probe", ["never"], ".", "text")])
    monkeypatch.setattr(cp, "HUB_STEP", cp.Step("hub", [sys.executable, "-c", "pass"], ".", "hub"))
    monkeypatch.setattr(cp, "CHECK_STEPS", [])
    monkeypatch.setattr(cp, "COPY_PROBE", (".probe/pult.json", "pult_copy.json"))
    res = tmp_path / "res"
    assert cp.main(["cheap", "--tree", str(tree), "--entity", "target", "--source", str(src), "--out", str(res)]) == 0
    assert json.loads((tree / "pult_copy.json").read_text(encoding="utf-8")) == {"marker": 7}
    assert json.loads((tree / cp.MARK).read_text(encoding="utf-8"))["entity"] == "target"


# ---- command list ----

def all_commands():
    out = [s.argv for s in cp.SETUP_STEPS + cp.CHECK_STEPS + [cp.HUB_STEP]]
    out += cp.core_commands(Path("/t/tree"), Path("/t/build"), 4)
    out += [cp.archive_commands(Path("/t/root"), Path("/t/tree"))[0]]
    return out


def test_the_command_list_holds_no_forbidden_name():
    for argv in all_commands():
        text = " ".join(argv)
        assert not any(w in text for w in FORBIDDEN), text
        assert not FORBIDDEN_RE.search(text), text


def test_the_command_list_is_data_with_known_programs():
    assert {a[0] for a in all_commands()} <= {"python3", "node", "git", "tar", "cmake", "ninja"}


def test_the_build_names_every_error_line_on_its_own():
    """One named guard must not hide an unnamed one in the same build (probe 778)."""
    errors = [
        "src/controls.cpp:19:1: error: static assertion failed: tripwire werkzeug-places: the tool rows",
        "src/x.cpp:3:1: error: static assertion failed: a guard nobody named",
        "tests/t.cpp:62:24: error: cannot convert 'float* [4]' to 'float* const (&)[5]'",
    ]
    names, unnamed = cp.classify_build(1, errors, errors, ENTRIES)
    assert names == {"werkzeug-places"}
    assert unnamed[0] == "build" and unnamed[1:] == errors[1:]


def test_a_build_whose_errors_are_all_named_has_no_unnamed_block():
    errors = ["a.cpp:1:1: error: static assertion failed: tripwire werkzeug-places: x"] * 3
    names, unnamed = cp.classify_build(1, errors, errors, ENTRIES)
    assert names == {"werkzeug-places"} and unnamed == []


def test_a_failed_build_without_error_lines_is_unnamed():
    names, unnamed = cp.classify_build(1, [], ["ninja: build stopped: subcommand failed."], ENTRIES)
    assert names == set() and unnamed[0] == "build"
