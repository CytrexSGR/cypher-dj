"""The test helper lists equal the generated tables; huellen_ring.KANAELE comes from the envelope slot table.
Run: cd djk/contract && python3 -m pytest -q tests/test_pult_lists.py"""
import sys
from pathlib import Path

CONTRACT_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CONTRACT_DIR))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import hulls_ring as huellen_ring  # noqa: E402
import pult_lists as L  # noqa: E402
import pult_table as P  # noqa: E402


def test_helper_lists_equal_the_generated_tables():
    assert L.PLACES == P.PLACE_NUMBERS
    assert L.PLACE_STRIPS == P.PLACE_STRIPS
    assert L.PLAYERS == P.PLAYER_NUMBERS
    assert L.BUSSES == P.BUS_PATHS
    assert L.SENDS == P.SEND_PATHS
    assert L.ALIAS_STREAMS == P.ALIAS_STREAMS
    assert L.INPUT_PAIRS == P.INPUT_PAIR_NUMBERS
    assert L.MIDI_IN_PORTS == P.MIDI_IN_PORT_NUMBERS


def test_derived_paths_and_suffix():
    assert L.PLAYER_PATHS == ["deck/1", "deck/2", "deck/3", "deck/4"]
    assert L.ALIAS_PATHS[:3] == ["erz/1", "erz/2", "erz/3"] and len(L.ALIAS_PATHS) == 8
    assert len(L.STRIP_PATHS) == len(P.PLACE_STRIPS) + len(P.BUS_PATHS) + 2 and L.STRIP_PATHS[-2:] == ["master", "cue"]
    assert L.with_suffix(L.BUSSES, "fader")[0] == "bus/1/fader"


def test_huellen_ring_names_come_from_the_slot_table():
    k = huellen_ring.KANAELE
    assert len(k) == 16
    assert k == [s["name"] for s in P.ENVELOPE_SLOTS[:16]]
    assert k[7] == "erz/4"
    assert k[11] == "erz/9"
    assert k[12] == "pad/1"
    assert k[2] == "deck/3"
