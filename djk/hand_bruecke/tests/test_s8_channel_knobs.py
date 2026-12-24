# The four dials under each screen: in the deck view loop size and nudge, in a place view and in the loop player the channel strip of
# what the screen shows (relative rows of pult.json on channel 13). Fake reports, no device, no network.
import pytest

import konsole
import s8_fake
import s8_view as s8_sicht
from test_s8_places import SESSION, desk

KEY_OF_PLACE = {n: f"screen_left_{n}" if n <= 4 else f"screen_right_{n - 4}" for n in range(1, 9)}
FULL = ["fader", "filter", "send/2", "trim"]


def turn(g, side, dial, counts=80):
    """One screen encoder moved by `counts` (40 counts are one step); the others stay where they are."""
    positions = g.__dict__.setdefault("encoder_positions", {})
    name = f"{side}_screen_encoder_{dial}"
    g.analog(encoder=dict(positions))
    positions[name] = (positions.get(name, 0) + counts) % 1000
    g.analog(encoder=dict(positions))


def strip_midi(g):
    return [m for m in g.midi if m[0] == 0xBC]


def test_every_dial_of_every_place_has_its_row_in_the_map():
    rows = s8_fake.pult_rows()
    seen = set()
    for mode in ("seq", "machine", "stream", "track", "loops"):
        for place in range(1, len(s8_sicht.LETTERS) + 1):
            for dial in s8_sicht.dials(mode, place):
                if dial is None:
                    continue
                _, path, cc = dial
                row = rows[("cc", 13, cc)]
                assert (row["ziel"], row["art"], row["kodierung"]) == (path, "relativ", "zweierkomplement"), (mode, place, cc)
                seen.add(cc)
    assert seen == set(range(64, 88))


def test_the_dials_follow_the_place_shown():
    assert [d and d[0] for d in s8_sicht.dials("seq", 5)] == ["LEVEL", "FILTER", "HALL", "TRIM"]
    assert [d and d[1] for d in s8_sicht.dials("machine", 8)] == [f"place/8/{p}" for p in FULL]
    assert [d and d[0] for d in s8_sicht.dials("track", 2)] == [None, None, "HALL", None]
    d_strip = konsole.PLACE_STRIPS[konsole.PLAYERS - 1]
    assert [d and d[1] for d in s8_sicht.dials("stream", konsole.PLAYERS)] == [None, None, f"{d_strip}/send/2", None]
    assert [d and d[0] for d in s8_sicht.dials("loops", 1)] == ["L LEVEL", "L FILTER", "L HALL", "L TRIM"]
    assert [d and d[0] for d in s8_sicht.dials("deck", 1)] == ["LOOP SIZE", "NUDGE", "ZOOM", "JUMP"]
    assert s8_sicht.dials("empty", 5) == [None] * 4 and s8_sicht.dials("unknown", 5) == [None] * 4


@pytest.mark.parametrize("side", ["left", "right"])
@pytest.mark.parametrize("dial", [1, 2, 3, 4])
def test_a_dial_of_a_module_place_turns_its_channel_strip(side, dial):
    g = desk()
    g.druecke(f"{side}_screen_right_1")                       # place E holds a SEQ deck
    turn(g, side, dial)
    assert strip_midi(g) == [bytes([0xBC, 64 + dial - 1, 2])]
    assert g.aufrufe == []


def test_turning_backwards_sends_a_negative_step():
    g = desk()
    g.druecke("left_screen_right_1")
    g.analog(encoder={"left_screen_encoder_1": 80})
    g.analog(encoder={"left_screen_encoder_1": 0})
    assert strip_midi(g) == [bytes([0xBC, 64, 126])]          # -2 in two's complement


def test_on_a_mixer_place_only_the_hall_dial_does_something():
    g = desk()
    g.druecke("left_screen_left_4")                           # D holds a strudel module
    for dial in (1, 2, 3, 4):
        turn(g, "left", dial)
    assert strip_midi(g) == [bytes([0xBC, 87, 2])] and g.aufrufe == []


def test_the_deck_view_has_loop_size_nudge_zoom_and_jump():
    g = desk()
    turn(g, "left", 1)
    turn(g, "left", 2, counts=100)
    turn(g, "left", 3)
    turn(g, "left", 4)
    assert [c[0] for c in g.aufrufe] == ["loop_groesse", "nudge", "spulen"] and g.midi == []
    assert g.b.stand["zoom"][1] == 8                          # two steps closer


def test_in_the_loop_player_the_dials_are_the_loop_channel():
    g = desk()
    g.druecke("right_deck")
    for dial in (1, 2, 3, 4):
        turn(g, "right", dial)
    assert strip_midi(g) == [bytes([0xBC, 80 + k, 2]) for k in range(4)]
    assert set(g.b.loop_groesse.values()) == {4}              # dial 1 is no longer the grid of the player


@pytest.mark.parametrize("key", ["screen_left_2", "screen_right_4"])
def test_an_empty_place_has_dead_dials(key):
    g = desk()
    g.druecke(f"left_{key}")
    for dial in (1, 2, 3, 4):
        turn(g, "left", dial)
    assert g.midi == [] and g.aufrufe == []


def test_an_unknown_place_has_dead_dials():
    g = desk(session=None)
    g.druecke("left_screen_right_1")
    for dial in (1, 2, 3, 4):
        turn(g, "left", dial)
    assert g.midi == [] and g.aufrufe == []
    assert SESSION["container"][4]["typ"] == "seq"            # the same place with a stand has dials
