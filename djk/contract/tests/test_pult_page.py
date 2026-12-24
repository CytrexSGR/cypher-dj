"""The page section of the pult source: colours, fields, banks and the player band. Each refusal of the validator with its message, the target source
of phase 3 (two banks and a band), the count probe of a grown place list and the arrays of today's page in pult.js and pult.ts."""
import copy
import json
import re
import subprocess
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parents[1]
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
import generate_pult as erzeuge_pult  # noqa: E402
from generate_pult_source import PultFehler, _build  # noqa: E402

TARGET = ROOT / "djk/tools/count_probe/target/phase3.json"


def target_raw():
    return erzeuge_pult.read_raw(TARGET)


def refuses(raw, message):
    with pytest.raises(PultFehler, match=message):
        _build(raw)


def test_a_container_without_a_colour_is_refused():
    raw = erzeuge_pult.read_raw()
    del raw["container"][2]["colour"]
    refuses(raw, r"container C: needs a colour")


def test_a_colour_must_be_a_custom_property_name():
    raw = erzeuge_pult.read_raw()
    raw["container"][0]["colour"] = "#ff0000"
    refuses(raw, r"container A: colour: '#ff0000' must be a custom property name")
    raw = erzeuge_pult.read_raw()
    raw["container"][3]["body_colour"] = "d3"
    refuses(raw, r"container D: body_colour: 'd3' must be a custom property name")


def test_a_missing_page_section_is_refused():
    raw = erzeuge_pult.read_raw()
    del raw["page"]
    refuses(raw, r"missing key page")


def test_the_fields_are_distinct_sides_and_rows():
    raw = erzeuge_pult.read_raw()
    raw["page"]["fields"][1] = {"side": "m", "row": 1}
    refuses(raw, r"page.fields\[1\]: needs side l or r and row 1 or 2")
    raw = erzeuge_pult.read_raw()
    raw["page"]["fields"][1] = {"side": "l", "row": 1}
    refuses(raw, r"page.fields\[1\]: side l row 1 is listed twice")


def test_a_place_in_no_bank_is_refused():
    raw = erzeuge_pult.read_raw()
    raw["page"]["banks"] = [["A", "B", "C"]]
    refuses(raw, r"page.banks: place D is in no bank")


def test_a_place_in_two_banks_is_refused():
    raw = erzeuge_pult.read_raw()
    raw["page"]["banks"] = [["A", "B", "C", "D"], ["A"]]
    refuses(raw, r"page.banks: place A is in more than one bank")


def test_a_bank_longer_than_the_fields_is_refused():
    raw = target_raw()
    raw["page"]["banks"] = [["A", "B", "C", "D", "E"], ["F", "G", "H"]]
    refuses(raw, r"page.banks\[0\]: holds 5 places, the fields are 4")


def test_a_bank_with_an_unknown_place_is_refused():
    raw = erzeuge_pult.read_raw()
    raw["page"]["banks"] = [["A", "B", "C", "D", "Z"]]
    refuses(raw, r"page.banks\[0\]: 'Z' is no place")


def test_a_loops_place_belongs_to_the_band_only():
    raw = target_raw()
    raw["page"]["banks"][1] = ["E", "F", "G", "L"]
    refuses(raw, r"page.banks: place L is a loops place and belongs to the player band")
    raw = target_raw()
    raw["page"]["player_band"] = []
    refuses(raw, r"page.player_band: loops place L is not in the player band")
    raw = target_raw()
    raw["page"]["player_band"] = ["L", "A"]
    refuses(raw, r"page.player_band: place A is no loops place")


def test_the_target_has_two_banks_and_a_band(tmp_path):
    d = erzeuge_pult.laden(TARGET)
    out = erzeuge_pult.erzeuge(d)
    js = next(t for k, t in out.items() if k.endswith("pult.js"))
    assert 'export const pultPageBanks = [[1, 2, 3, 4], [5, 6, 7, 8]];' in js
    assert 'export const pultPlayerBand = [9];' in js
    assert re.search(r'pultPlaceColour = \["var\(--a\)", "var\(--b\)", "var\(--l1\)", "var\(--l2\)", "var\(--p5\)", "var\(--p6\)", "var\(--p7\)", "var\(--p8\)", "var\(--pl\)"\];', js)
    assert re.search(r'pultPlaceBodyColour = \["var\(--a\)", "var\(--b\)", "var\(--d3\)", "var\(--d3\)", "var\(--p5\)"', js)


def test_the_probe_of_the_target_grows_the_band_or_the_banks(tmp_path):
    grown = erzeuge_pult.probe(target_raw(), "places+1")
    # a pad place grows, not a second place of the loop player: the guards of the place lists fire for the pad place one past the source
    new = grown["container"][-1]
    pads = [c for c in target_raw()["container"] if c["kind"] == "pad"]
    assert new["kind"] == "pad" and new["pfad"] == f"pad/{len(pads) + 1}" and new["id"] == "M"
    assert grown["page"]["player_band"] == ["L"] and grown["page"]["banks"][-1] == ["M"]
    _build(grown)


# pult.json from before the flip, unchanged: the probe's "new bank when the last is full" needs a source whose last bank is full.
FOUR_PLACES = HERE / "tests/data/pult_four_places.json"


def test_the_probe_of_today_joins_a_new_bank_when_the_last_is_full(tmp_path):
    grown = erzeuge_pult.probe(erzeuge_pult.read_raw(FOUR_PLACES), "places+1")
    assert grown["container"][-1]["colour"] == "--l2" and grown["container"][-1]["body_colour"] == "--d3"
    assert grown["page"]["banks"] == [["A", "B", "C", "D"], ["E"]]
    _build(grown)


def test_grow_page_fills_a_bank_before_it_opens_a_new_one():
    from generate_pult_page import grow_page
    m = {"container": [{"id": "A", "kind": "deck", "colour": "--a"}, {"id": "B", "kind": "deck", "colour": "--b"}, {"id": "C", "kind": "deck"}],
         "page": {"fields": [{"side": "l", "row": 1}, {"side": "r", "row": 1}, {"side": "l", "row": 2}], "banks": [["A", "B"]], "player_band": []}}
    grow_page(m)
    assert m["page"]["banks"] == [["A", "B", "C"]] and m["container"][2]["colour"] == "--b"


def test_the_arrays_of_today_are_what_the_page_uses_today():
    d = erzeuge_pult.laden()
    out = erzeuge_pult.erzeuge(d)
    js = next(t for k, t in out.items() if k.endswith("pult.js"))
    ts = next(t for k, t in out.items() if k.endswith("pult.ts"))
    assert 'export const pultPlaceColour = ["var(--a)", "var(--b)", "var(--l1)", "var(--l2)", "var(--p5)", "var(--p6)", "var(--p7)", "var(--p8)", "var(--pl)"];' in js
    assert 'export const pultPlaceBodyColour = ["var(--a)", "var(--b)", "var(--d3)", "var(--d3)", "var(--p5)", "var(--p6)", "var(--p7)", "var(--p8)", "var(--pl)"];' in js
    assert 'export const pultPageFields = [{"side": "l", "row": 1}, {"side": "r", "row": 1}, {"side": "l", "row": 2}, {"side": "r", "row": 2}];' in js
    assert 'export const pultPageBanks = [[1, 2, 3, 4], [5, 6, 7, 8]];' in js and 'export const pultPlayerBand = [9];' in js
    assert 'export const pultPageBanks = [[1, 2, 3, 4], [5, 6, 7, 8]] as const;' in ts


def test_the_generated_files_of_the_tree_are_current():
    r = subprocess.run([sys.executable, str(HERE / "generate_pult.py"), "--pruefen"], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stdout + r.stderr
