"""The name lists the name-list checkers derive from the console source (name_list_universes) equal today's literals, follow the
source when it changes, and the send rows of the Leitstand stand-in are tied to the sends of the source."""
import json
import sys
from pathlib import Path

import pytest

HIER = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HIER))
import generate_pult as erzeuge_pult  # noqa: E402
import name_list_universes as nlu  # noqa: E402


@pytest.fixture(scope="module")
def d():
    return erzeuge_pult.laden()


def test_player_alternation(d):
    assert nlu.player_alternation(d) == "(?:deck/[1-4])"


def test_player_count_and_one_past(d):
    assert nlu.player_count(d) == 4
    assert nlu.one_past(d, "players") == 5
    assert nlu.one_past(d, "bk") == 65


def test_player_paths(d):
    assert nlu.player_paths(d) == ["deck/1", "deck/2", "deck/3", "deck/4"]


def test_sc_ranges(d):
    assert nlu.sc_ranges(d) == {"komp/sc": (0, 9), "gate/sc": (0, 9), "spektrum/kanal": (0, 14)}


def test_bk_strip_counts(d):
    assert nlu.bk_strip_counts(d) == [("deck", 4), ("pad", 3), ("bus", 4)]


def test_bk_send_refused(d):
    assert nlu.bk_send_refused(d) == ["fx/1/bk/1", "fx/2/bk/1", "fx/5/bk/1", "fx/3/bk/0", "fx/3/bk/65", "fx/4/bk/70", "fx/4/bk/100"]


def test_bk_other_refused(d):
    assert nlu.bk_other_refused(d) == ["master/bk/0", "master/bk/65", "cue/bk/1", "deck/1/bk/65", "deck/1/bk/0", "pad/3/bk/1",
                                       "deck/1/bk/010", "deck/1/bk/033", "deck/1/bk/640", "deck/1/bk/9x"]


def test_kanal_refused(d):
    assert nlu.kanal_refused(d) == ["deck/3", "deck/4", "pad/3", "erz/1", "erz/8", "bus/0", "bus/5", "fx/3", "spur/1"]


def test_hoer_kanal_refused(d):
    assert nlu.hoer_kanal_refused(d) == ["pad/3", "deck/0", "deck/5", "erz/1", "erz/8", "bus/0", "bus/5", "fx/3", "spur/1"]


def test_return_refused(d):
    assert nlu.return_refused(d) == ("spur/129/send/1", "spur/1/send/9", "spur/1/send/0", "grp/17/send/1", "ret/9/fader", "ret/0/fader",
                                     "ret/1/hall/mix", "ret/1/send/1", "ret/1/trim")


def test_tool_channels(d):
    want = ([f"deck/{n}" for n in range(0, 6)] + [f"erz/{n}" for n in range(0, 11)] + [f"pad/{n}" for n in range(0, 4)]
            + [f"bus/{n}" for n in range(0, 6)])
    assert nlu.tool_channels(d) == want


def test_one_past_follows_the_source(tmp_path):
    src = json.loads((HIER / "pult.json").read_text(encoding="utf-8"))
    src["busse"].append("bus/5")
    path = tmp_path / "pult.json"
    path.write_text(json.dumps(src), encoding="utf-8")
    d5 = erzeuge_pult.laden(path)
    assert nlu.kanal_refused(d5)[-3:] == ["bus/6", "fx/3", "spur/1"]
    assert "bus/6" in nlu.tool_channels(d5)


def test_vorgabe_suffix_send_rows_are_tied(d):
    import mock_conductor as al
    sends = erzeuge_pult.range_max(d, "sends")
    assert al._check_send_keys(al._VORGABE_SUFFIX, sends) is None
    for wrong in (sends - 1, sends + 1):
        with pytest.raises(RuntimeError, match=r"^_VORGABE_SUFFIX: send rows"):
            al._check_send_keys(al._VORGABE_SUFFIX, wrong)
