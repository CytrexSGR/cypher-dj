# The APC20 maps (djk/config/controller/apc20.json and pult.json): column n of the desk is place n (fader, PFL, LO kill). Columns 1..4 and every
# other entry stay byte-equal to the maps before the eight places; the transport and hot cue rows exist for the deck players only.
import hashlib
import json
import re
from pathlib import Path

import pytest

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import konsole  # noqa: E402

ORDNER = Path(__file__).resolve().parents[2] / "config" / "controller"
# sha256 of the file lines without the entries of the columns 5..8, taken before the change; pult.json again on 2026-12-22, after the
# five S8 rows of the send knobs that had no effect left it (test_s8_fx.py names them), and both on 2026-12-23 for the CUE LEVEL row
# (CC 47 -> cue/mix, test_apc_production.py); pult.json on 2026-12-24 for the practice key (note 86 -> modul/practice/key)
REST = {"apc20.json": "d35919fe29e9688af2e9a428a5ae21ba02a40afa94566ca072e3e5cbd7a0ded4",
        "pult.json": "f34f4fca2bfd0892f4430a24da8171ffab3b61c8497c60eb8cabd3edec34f164"}
SPALTEN = len(konsole.PLACE_STRIPS)          # the columns of the APC20: one per place
ZEILEN = {"fader": ("cc", 7), "pfl": ("note", 49), "kill/tief": ("note", 50)}


def laden(name):
    return json.loads((ORDNER / name).read_text(encoding="utf-8"))["eintraege"]


def spalte(name, kanal):
    return {(e["nachricht"]["typ"], e["nachricht"]["nr"]): e for e in laden(name)
            if e["nachricht"]["kanal"] == kanal and not (e["nachricht"]["typ"] == "cc" and e["nachricht"]["nr"] == 14)}


def added_for_the_s8(line):
    """A row the S8 desk got later, on the channels of its deck sections (test_s8_sync.py and test_s8_channel_knobs.py)."""
    row = re.search(r'"kanal": 1[34], "nr": (\d+)\}', line)
    return row is not None and (28 <= int(row[1]) <= 31 or 60 <= int(row[1]) <= 87)


@pytest.mark.parametrize("name", sorted(REST))
def test_everything_but_the_columns_5_to_8_is_byte_equal(name):
    zeilen = (ORDNER / name).read_text(encoding="utf-8").split("\n")
    rest = [z for z in zeilen if not any('"kanal": %d,' % k in z for k in range(konsole.PLAYERS + 1, SPALTEN + 1))]
    rest = [z for z in rest if not added_for_the_s8(z)]
    assert hashlib.sha256("\n".join(rest).encode()).hexdigest() == REST[name]


@pytest.mark.parametrize("name", sorted(REST))
@pytest.mark.parametrize("kanal", range(konsole.PLAYERS + 1, SPALTEN + 1))
def test_the_columns_5_to_8_carry_fader_pfl_and_lo_kill_of_their_place(name, kanal):
    s = spalte(name, kanal)
    strip = konsole.PLACE_STRIPS[kanal - 1]
    assert {k: e["ziel"] for k, e in s.items()} == {v: f"{strip}/{suffix}" for suffix, v in ZEILEN.items()}
    erste = spalte(name, 1)
    for key, e in s.items():   # the same curve, art and quantisation as the first column
        assert {k: v for k, v in e.items() if k not in ("nachricht", "ziel")} == {k: v for k, v in erste[key].items() if k not in ("nachricht", "ziel")}


@pytest.mark.parametrize("name", sorted(REST))
def test_no_strudel_stream_is_left_on_the_desk_columns(name):
    assert [e["ziel"] for e in laden(name) if e["ziel"].startswith("erz/")] == []


def test_the_new_apc_columns_are_the_same_in_both_maps():
    for kanal in range(konsole.PLAYERS + 1, SPALTEN + 1):
        assert spalte("apc20.json", kanal) == spalte("pult.json", kanal)
