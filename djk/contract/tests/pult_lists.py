"""Test helper: the console lists from the generated pult tables (one source). Use these instead of [1, 2, 3, 4] in tests."""
import sys
from pathlib import Path

CONTRACT_DIR = Path(__file__).resolve().parents[1]
if str(CONTRACT_DIR) not in sys.path:
    sys.path.insert(0, str(CONTRACT_DIR))
import pult_table as _p  # noqa: E402

PLACES = list(_p.PLACE_NUMBERS)
PLACE_STRIPS = list(_p.PLACE_STRIPS)
PLAYERS = list(_p.PLAYER_NUMBERS)
PLAYER_PATHS = [f"{_p.PLAYER_PREFIX}/{n}" for n in _p.PLAYER_NUMBERS]
BUSSES = list(_p.BUS_PATHS)
SENDS = list(_p.SEND_PATHS)
ALIAS_STREAMS = list(_p.ALIAS_STREAMS)
ALIAS_PATHS = [f"erz/{n}" for n in _p.ALIAS_STREAMS]
INPUT_PAIRS = list(_p.INPUT_PAIR_NUMBERS)
MIDI_IN_PORTS = list(_p.MIDI_IN_PORT_NUMBERS)
STRIP_PATHS = PLACE_STRIPS + BUSSES + [_p.MASTER, _p.CUE]


def with_suffix(paths, suffix):
    return [f"{p}/{suffix}" for p in paths]
