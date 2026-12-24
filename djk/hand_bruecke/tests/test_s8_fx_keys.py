# The beat FX keys and knobs of the S8 through the bridge: what goes to the core as MIDI, what the FX model is asked, and the
# TEMPO knob once the key map knows it. No device, no network.
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import konsole  # noqa: E402
import s8_fx  # noqa: E402
import s8_map as K  # noqa: E402
from s8_fake import Geraet, pult_rows  # noqa: E402

LEFT, RIGHT = K.SEITE["left"], K.SEITE["right"]
SESSION = {"container": [{"typ": t} for t in ("track", "track", "track", "track", "seq", "maschine", "stems", "leer")]}


def desk(**unit):
    g = Geraet()
    g.fx_state = ({1: dict(s8_fx.DEFAULT, **unit), 2: dict(s8_fx.DEFAULT, **unit)}, {1: set(), 2: set()})
    g.server.routes.update({"/fx": {"ok": True}, "/fx/zuweisung": {"ok": True}})
    g.b.stand["session"] = SESSION
    return g


def turn(g, name, *raw):
    for v in raw:
        g.analog({name: v})
        g.later(0.1)


def fx_posts(g):
    return [b for p, b in g.server.posts() if p == "/fx"]


def routed(g):
    return [(b["einheit"], b["kanal"], b["an"]) for p, b in g.server.posts() if p == "/fx/zuweisung"]


def cc(g):
    return [((m[0] & 0x0F) + 1, m[1]) for m in g.midi if m[0] & 0xF0 == 0xB0]


@pytest.mark.parametrize("seite, unit", [("left", 1), ("right", 2)])
@pytest.mark.parametrize("nr, field", [(1, "wet"), (2, "beats"), (3, "param1")])
def test_the_three_knobs_set_the_unit_of_their_side_and_send_no_midi(seite, unit, nr, field):
    g = desk()
    turn(g, f"{seite}_fx_dial_{nr}", 0, 0, 4095)
    assert fx_posts(g) and fx_posts(g)[-1]["einheit"] == unit
    assert fx_posts(g)[-1][field] == {"wet": 1.0, "beats": 16, "param1": 1.0}[field]
    assert cc(g) == []


@pytest.mark.parametrize("seite, channel, row", [("left", LEFT, "color/param"), ("right", RIGHT, "duck/tiefe")])
def test_the_fourth_knob_stays_the_midi_row_of_pult_json(seite, channel, row):
    g = desk()
    turn(g, f"{seite}_fx_dial_4", 0, 2000)
    assert cc(g) == [(channel, 23)] and pult_rows()[("cc", channel, 23)]["ziel"] == row and fx_posts(g) == []


def test_shift_and_the_third_knob_on_the_right_is_the_hall_return_and_the_core_learns_where_it_stands_first():
    g = desk()
    g.tasten()
    turn(g, "right_fx_dial_3", 0, 0)
    g.aufrufe.clear()
    g.tasten("right_shift")
    assert [a for n, a in g.aufrufe if n == "stellung"] == [([("fx/2/rueckweg", 0)],)]
    turn(g, "right_fx_dial_3", 2000)
    assert cc(g) == [(RIGHT, 22)] and pult_rows()[("cc", RIGHT, 22)]["ziel"] == "fx/2/rueckweg"
    assert fx_posts(g) == []
    g.tasten()
    turn(g, "right_fx_dial_3", 2100)
    assert cc(g) == [(RIGHT, 22)] and fx_posts(g) == [], "back to the parameter: it learns first, nothing jumps"


def test_shift_on_the_left_leaves_the_third_knob_the_parameter():
    g = desk()
    g.tasten()
    g.tasten("left_shift")
    turn(g, "left_fx_dial_3", 0, 4095)
    assert fx_posts(g)[-1]["param1"] == 1.0 and cc(g) == []


def test_in_the_loop_player_the_knobs_are_its_layers_and_afterwards_learn_again():
    g = desk()
    turn(g, "left_fx_dial_1", 0, 4095)
    n = len(fx_posts(g))
    g.druecke("left_deck")
    turn(g, "left_fx_dial_1", 1000)
    g.druecke("left_deck")
    turn(g, "left_fx_dial_1", 1100)
    assert len(fx_posts(g)) == n and cc(g) == []


def test_fx_on_fx_here_and_one_bar_are_the_first_three_keys():
    g = desk()
    g.druecke("left_fx_1")
    g.later(0.1)
    assert [b["an"] for b in fx_posts(g)] == [True]
    g.druecke("left_screen_right_2")   # show place F
    g.druecke("left_fx_2")
    g.later(0.1)
    assert routed(g) == [(1, konsole.PLACE_STRIPS[konsole.PLACE_LETTERS.index("F")], True)]
    g.fx_state = ({1: dict(s8_fx.DEFAULT), 2: dict(s8_fx.DEFAULT)}, {1: set(), 2: set()})
    g.later(2)
    g.beat = 6.0
    g.druecke("right_fx_3")
    g.later(1.05)
    assert [(b["einheit"], b["an"]) for b in fx_posts(g)][-1] == (2, True)
    g.druecke("left_fx_4")
    assert g.midi == [], "the fourth key is dead"


def test_a_held_fx_on_ends_on_release_also_when_the_loop_player_opened_meanwhile():
    g = desk()
    g.tasten()
    g.tasten("left_fx_1")
    g.later(0.5)
    g.tasten("left_fx_1", "left_deck")
    g.tasten("left_deck")
    g.tasten()
    g.later(0.1)
    assert [b["an"] for b in fx_posts(g)] == [True, False]


def test_fx_select_held_makes_the_pads_the_effect_list():
    g = desk()
    g.tasten()
    g.tasten("left_fx_select")
    assert g.b.sicht[1].fx_list
    g.tasten("left_fx_select", "left_pad_5")
    g.tasten("left_fx_select")
    g.later(0.1)
    assert fx_posts(g)[-1]["art"] == 5
    g.tasten("left_fx_select", "left_shift", "left_pad_4")
    g.tasten("left_fx_select", "left_shift")
    g.later(0.1)
    assert fx_posts(g)[-1]["art"] == 12
    n = len(fx_posts(g))
    g.tasten("left_fx_select", "left_shift", "left_pad_5")   # past the last effect
    g.tasten()
    g.later(0.1)
    assert len(fx_posts(g)) == n and not g.b.sicht[1].fx_list
    assert not [a for a, _ in g.aufrufe if a == "hotcue"]
    assert {m[1] for m in g.midi} == {K.NOTE_SHIFT}, "SHIFT itself goes on to the core as before, nothing else"


@pytest.mark.parametrize("letter", "abcd")
def test_the_fx_keys_of_a_mixer_channel_switch_the_units_on_it(letter):
    g = desk()
    strip = konsole.PLACE_STRIPS["abcd".index(letter)]
    g.druecke(f"mixer_fx_1_{letter}")
    g.later(2)
    g.druecke(f"mixer_fx_2_{letter}")
    assert routed(g) == [(1, strip, True), (2, strip, True)] and g.midi == []


def test_an_unplugged_s8_lets_a_held_effect_go():
    g = desk()
    g.tasten()
    g.tasten("left_fx_1")
    g.later(0.5)
    g.b.release_all()
    g.later(0.1)
    assert [b["an"] for b in fx_posts(g)] == [True, False]


def nibble(value, byte=3, shift=0):
    return {byte: value << shift}


def test_the_tempo_knob_is_dead_until_the_key_map_names_it():
    g = desk()
    g.b.tempo_nibble = None
    g.b.stand["lage"] = {"uhr": {"bpm": 126.0}}
    g.tasten()
    g.tasten(nibble=nibble(1))
    assert not [a for a, _ in g.aufrufe if a == "tempo"]


def test_a_named_tempo_knob_moves_the_master_tempo_by_a_tenth_with_shift_by_one():
    g = desk()
    g.b.tempo_nibble = (3, 0)
    g.b.stand["lage"] = {"uhr": {"bpm": 126.0}}
    g.tasten()
    g.tasten(nibble=nibble(1))
    g.tasten(nibble=nibble(2))
    g.tasten("left_shift", nibble=nibble(2))
    g.tasten("left_shift", nibble=nibble(1))
    assert [a[0] for n, a in g.aufrufe if n == "tempo"] == [126.1, 126.2, 125.2]
    assert g.b.stand["tempo"][0] == 125.2
