"""The generators accept the target source of phase 3 (nine places: A to D, E to H of kind module, L of kind loops, none of the five
with a player). The outputs of the target source are written to a temp folder and read back. Today's source is checked in test_pult.py."""
import importlib.util
import json
import re
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parents[1]
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
import generate_pult as erzeuge_pult  # noqa: E402

TARGET = ROOT / "djk/tools/count_probe/target/phase3.json"
TODAY = HERE / "pult.json"


@pytest.fixture(scope="module")
def target(tmp_path_factory):
    d = erzeuge_pult.laden(TARGET)
    out = tmp_path_factory.mktemp("target")
    for rel, text in erzeuge_pult.erzeuge(d).items():
        (out / Path(rel).name).write_text(text, encoding="utf-8")
    spec = importlib.util.spec_from_file_location("pult_tabelle_target", out / "pult_table.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return d, out, module


def test_the_target_source_has_nine_places(target):
    d, _, py = target
    assert py.PLACES == len(d["container"]) == 9
    assert py.PLACE_KINDS == ["deck", "deck", "pad", "pad", "module", "module", "module", "module", "loops"]
    assert py.PLACE_STRIPS[4:] == ["place/5", "place/6", "place/7", "place/8", "loops/1"]
    assert py.PLACE_KIND_NAMES == ["deck", "pad", "module", "loops"]


def test_places_without_a_player_have_none(target):
    _, out, py = target
    assert py.PLACE_PLAYER == [1, 2, 3, 4, None, None, None, None, None]
    assert [py.player_of_place(n) for n in range(5, 10)] == [None] * 5
    assert re.search(r"PULT_CONTAINER_PLAYER\[9\] = \{1, 2, 3, 4, 0, 0, 0, 0, 0\}", (out / "pult_table.h").read_text(encoding="utf-8"))
    assert "pultContainerPlayer = [1, 2, 3, 4, null, null, null, null, null]" in re.sub(r"\s+", " ", (out / "pult.ts").read_text(encoding="utf-8"))


def test_pad_places_stay_c_and_d(target):
    _, _, py = target
    assert [py.pad_index(n) for n in range(1, 10)] == [0, 0, 1, 2, 0, 0, 0, 0, 0]
    assert (py.place_of_pad(1), py.place_of_pad(2)) == (3, 4)
    assert py.place_of_pad(max(py.pad_index(n) for n in range(1, 10)) + 1) == 0


def test_kind_of_place_and_the_fixed_place(target):
    _, out, py = target
    assert [py.kind_of_place(n) for n in (5, 8, 9, 10)] == ["module", "module", "loops", None]
    assert [py.is_fixed_place(n) for n in range(0, 11)] == [False] * 9 + [True, False]
    ts = (out / "pult.ts").read_text(encoding="utf-8")
    assert "export type PultPlaceKind = 'deck' | 'pad' | 'module' | 'loops';" in ts
    assert re.search(r"pultFixedPlaces\b.*\[9\]", re.sub(r"\s+", " ", ts))
    assert "export function isFixedPlace(" in ts and "export function isFixedPlace(" in (out / "pult.js").read_text(encoding="utf-8")
    h = (out / "pult_table.h").read_text(encoding="utf-8")
    assert "PULT_FIXED_PLACES[PULT_FIXED_PLACES_N] = {9};" in h and "is_fixed_place(int n)" in h
    assert "PultPlaceKind : int { none = 0, deck = 1, pad = 2, module = 3, loops = 4 }" in h


def test_the_envelope_ring_holds_the_places_in_the_extension_block(target):
    _, out, py = target
    assert py.ENVELOPE_MAIN_SLOTS == 16 and py.ENVELOPE_EXTENSION_SLOTS == 6
    assert [s["name"] for s in py.ENVELOPE_SLOTS[16:]] == ["erz/10", "place/5", "place/6", "place/7", "place/8", "loops/1"]
    assert [py.envelope_slot_of(n) for n in ("deck/1", "place/5", "loops/1")] == [0, 17, 21]
    assert "return slot >= 0 ? slot : pult_envelope_find(PultEnvelopeSlotKind::extension, -place);" in (out / "pult_table.h").read_text(encoding="utf-8")


def test_the_recorder_codes_follow_the_places(target):
    _, _, py = target
    codes = {r["code"]: r["name"] for r in py.REC_CODES if r["kind"] == "place"}
    assert codes.get(25) == "place/5" and codes.get(29) == "loops/1"


def test_today_has_one_fixed_place_and_the_new_places_sit_in_the_extension_block():
    d = erzeuge_pult.laden(TODAY)
    assert [c["id"] for c in d["container"] if c["kind"] == "loops"] == ["L"]
    assert [s["place"] for s in d["ring"]["slots"] if s["kind"] == "extension" and "place" in s] == ["E", "F", "G", "H", "L"]
    h = erzeuge_pult.erzeuge(d)[erzeuge_pult.ZIELE["h"]]
    assert "PULT_FIXED_PLACES[PULT_FIXED_PLACES_N] = {9};" in h


def test_a_place_extension_must_name_a_place(tmp_path):
    raw = json.loads(TARGET.read_text(encoding="utf-8"))
    raw["ring"]["slots"][17]["place"] = "Z"
    p = tmp_path / "pult.json"
    p.write_text(json.dumps(raw), encoding="utf-8")
    with pytest.raises(erzeuge_pult.PultFehler, match="ring slot 17"):
        erzeuge_pult.laden(p)


def test_machine_places_are_every_place_but_the_fixed_one(target):
    """D12: a place of the kind loops cannot hold a groove machine; the machine rows exist for the others."""
    d, out, py = target
    fixed = sum(1 for c in d["container"] if c["kind"] == "loops")
    assert fixed == 1
    assert erzeuge_pult.range_max(d, "machines.places") == len(d["container"]) - fixed
    assert py.MACHINE_PLACES == len(d["container"]) - fixed
    assert f"PULT_MACHINE_PLACES = {len(d['container']) - fixed};" in (out / "pult_table.h").read_text(encoding="utf-8")
    assert all(n > py.MACHINE_PLACES for n in py.FIXED_PLACES)   # the machine places are the numbers 1 to MACHINE_PLACES


def test_machine_places_follow_the_places_today():
    d = erzeuge_pult.laden(TODAY)
    assert erzeuge_pult.range_max(d, "machines.places") == len(d["container"]) - 1 == 8   # every place but the loop player
