# The FX zone at the top of an S8 screen (the words of the four knobs and the keys under them), the effect list on the pads, the
# TEMPO line, and what the screen loop takes about the units from the event stream. No device, no network.
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

np = pytest.importorskip("numpy")
pytest.importorskip("PIL")

from PIL import Image  # noqa: E402

import s8_display as s8_anzeige  # noqa: E402
import s8_frame  # noqa: E402
import s8_fx  # noqa: E402
import s8_lights  # noqa: E402
from s8_picture import assert_clean, spy_texts  # noqa: E402
from test_s8_screen_frame import LAGE, Screen, bridge  # noqa: E402

UNIT = dict(s8_fx.DEFAULT, art=1, beats=0.5, wet=0.35, param1=0.5)


class Units:
    """Stands in for s8_fx.Fx: what the screen asks of it."""

    def __init__(self, unit=UNIT, channels=("deck/1",), bar=None, catching=(), notice=None):
        self.u, self.c, self.bar, self.catch, self.said = unit, set(channels), bar, set(catching), notice

    def unit(self, u):
        return None if self.u is None else dict(self.u)

    def channels(self, u):
        return set(self.c)

    def bar_state(self, u):
        return self.bar

    def catching(self, u):
        return set(self.catch)

    def notice(self, u):
        return self.said


def show(monkeypatch, tmp_path, name, side=1, fx=None, tempo=None, screen=None, fx_list=False, **k):
    seen = spy_texts(monkeypatch)
    b = bridge(side=side, **k)
    b["fx"] = Units() if fx is None else fx
    b["sicht"][side].fx_list = fx_list
    if tempo:
        b["tempo"] = tempo
    img = s8_frame.frame(side, b, screen or Screen())
    assert_clean(seen, name)
    Image.fromarray(img).save(tmp_path / f"{name}.png")
    return img, [t for t, _ in seen]


def test_the_knobs_and_keys_above_the_screen_have_their_words(monkeypatch, tmp_path):
    _, words = show(monkeypatch, tmp_path, "unit")
    for word in ("WET 35", "BEATS 1/2", "FEEDBACK 50", "COLOR 50", "ECHO off", "→ A", "1 BAR", "FX1 on A"):
        assert word in words, word


def test_the_right_side_has_its_unit_the_duck_depth_and_under_shift_the_hall_return(monkeypatch, tmp_path):
    lage = dict(LAGE, regler=dict(LAGE["regler"], **{"duck/tiefe": -12.0}))
    _, words = show(monkeypatch, tmp_path, "right", side=2, lage=lage, fx=Units(channels=("deck/2", "master")))
    assert "DUCK -12 dB" in words and "FX2 on B M" in words and "HALL RET 0 dB" not in words
    monkeypatch.undo()
    _, held = show(monkeypatch, tmp_path, "right_shift", side=2, lage=lage, shift=True)
    assert "HALL RET 0 dB" in held and not [w for w in held if w.startswith("FEEDBACK")]
    monkeypatch.undo()
    _, left = show(monkeypatch, tmp_path, "left_shift", shift=True)
    assert "FEEDBACK 50" in left


@pytest.mark.parametrize("channels, filled", [(("deck/1",), True), (("place/8",), False), ((), False), (("master",), True),
                                              (("loops/1",), True), (("place/8", "deck/2"), True)])
def test_the_effect_key_is_filled_only_where_it_can_be_heard(monkeypatch, tmp_path, channels, filled):
    """FX HERE on the empty place H: REVERB stays on, nothing is heard of it."""
    img, words = show(monkeypatch, tmp_path, "heard", fx=Units(unit=dict(UNIT, art=5, an=True), channels=channels))
    assert "REVERB on" in words
    corner = tuple(int(c) for c in img[s8_frame.s8_pictures.KEY_TOP + 2, s8_frame.TAB_W + 6])
    assert (corner == s8_lights.FX_COLOUR) is filled


def test_a_running_unit_reads_on_and_one_bar_has_no_word(monkeypatch, tmp_path):
    _, words = show(monkeypatch, tmp_path, "on", fx=Units(unit=dict(UNIT, an=True)))
    assert "ECHO on" in words and "1 BAR" not in words


@pytest.mark.parametrize("bar, word", [("waiting", "1 BAR"), ("running", "1 BAR")])
def test_one_bar_keeps_its_word_while_it_waits_or_runs(monkeypatch, tmp_path, bar, word):
    _, words = show(monkeypatch, tmp_path, bar, fx=Units(unit=dict(UNIT, an=bar == "running"), bar=bar))
    assert word in words


def test_an_effect_without_a_parameter_names_no_third_knob(monkeypatch, tmp_path):
    _, words = show(monkeypatch, tmp_path, "roll", fx=Units(unit=dict(UNIT, art=9)))
    assert "ROLL off" in words and not [w for w in words if w.startswith(tuple(p for p in s8_fx.PARAM_WORD.values() if p))]


def test_fx_here_shows_the_shown_place_and_is_filled_when_the_unit_is_there(monkeypatch, tmp_path):
    away, words = show(monkeypatch, tmp_path, "away", place=6, fx=Units(channels=("deck/1",)))
    assert "→ F" in words
    monkeypatch.undo()
    here, _ = show(monkeypatch, tmp_path, "here", place=6, fx=Units(channels=("place/6",)))
    assert (away[:s8_frame.FX_H] != here[:s8_frame.FX_H]).any()


def test_without_the_state_of_the_core_the_zone_says_so_and_names_no_control(monkeypatch, tmp_path):
    _, words = show(monkeypatch, tmp_path, "unknown", fx=Units(unit=None))
    assert "FX1: no data" in words and not [w for w in words if w.startswith(("WET", "BEATS", "ECHO", "1 BAR"))]


def test_fx_select_held_names_the_effects_on_the_pads(monkeypatch, tmp_path):
    _, words = show(monkeypatch, tmp_path, "list", fx_list=True)
    for word in ("ECHO", "FLANGER", "PHASER", "FILTER", "REVERB", "DELAY", "PING PONG", "TRANS"):
        assert word in words, word
    assert any(w.startswith("FX1 LIST") for w in words) and not [w for w in words if w.startswith("CUE ")]
    monkeypatch.undo()
    _, more = show(monkeypatch, tmp_path, "list_shift", fx_list=True, shift=True)
    assert [w for w in ("ROLL", "SLIP ROLL", "BRAKE", "SPIRAL") if w in more] == ["ROLL", "SLIP ROLL", "BRAKE", "SPIRAL"]


def test_the_pad_lights_of_the_list_follow_the_chosen_effect():
    lights = s8_lights.fx_list_colours(dict(UNIT, art=2), False)
    assert lights[1] == s8_lights.FX_COLOUR and len({lights[0], lights[2], lights[7]}) == 1 and lights[0] != lights[1]
    shifted = s8_lights.fx_list_colours(dict(UNIT, art=12), True)
    assert shifted[3] == s8_lights.FX_COLOUR and shifted[4] == shifted[7] == (0, 0, 0)


def test_in_the_loop_player_the_zone_is_the_layer_and_its_keys(monkeypatch, tmp_path):
    _, words = show(monkeypatch, tmp_path, "loops", loops=True)
    for word in ("FLT", "LO", "MID", "HI"):
        assert word in words, word
    assert [w for w in words if w.startswith("FLT T")] and not [w for w in words if w.startswith(("WET", "ECHO", "1 BAR"))]
    monkeypatch.undo()
    _, held = show(monkeypatch, tmp_path, "loops_shift", loops=True, shift=True)
    assert "HALL" in held and "DELAY" in held and "MID" not in held


def test_a_knob_that_has_not_picked_up_is_marked(monkeypatch, tmp_path):
    plain, _ = show(monkeypatch, tmp_path, "plain")
    monkeypatch.undo()
    catching, words = show(monkeypatch, tmp_path, "catching", fx=Units(catching=(1,)))
    assert "WET 35" in words and (plain[:s8_frame.FX_H] != catching[:s8_frame.FX_H]).any()


def test_a_tempo_turn_and_a_refusal_of_the_unit_are_named_on_the_head_line(monkeypatch, tmp_path):
    import time
    _, words = show(monkeypatch, tmp_path, "tempo", tempo=(126.3, time.monotonic(), None))
    assert "TEMPO 126.3" in words
    monkeypatch.undo()
    _, refused = show(monkeypatch, tmp_path, "tempo_refused", tempo=(126.3, time.monotonic(), "tempo_karte"))
    assert "TEMPO not changed: tempo_karte" in refused
    monkeypatch.undo()
    _, old = show(monkeypatch, tmp_path, "tempo_old", tempo=(126.3, time.monotonic() - 10, None))
    assert not [w for w in old if w.startswith("TEMPO")]
    monkeypatch.undo()
    _, said = show(monkeypatch, tmp_path, "said", fx=Units(notice="1 BAR: no clock"))
    assert "1 BAR: no clock" in said


def test_the_picture_is_redrawn_when_the_units_change():
    b = bridge()
    b["fx"] = fx = s8_fx.Fx(lambda *a: None, core=lambda: ({1: None, 2: None}, {1: set(), 2: set()}), anfrage=lambda *a, **k: {},
                            thread=False, start=lambda fn: None)
    first = s8_frame.signature(1, b)
    fx.press_on(1)
    second = s8_frame.signature(1, b)
    b["sicht"][1].fx_list = True
    assert first != second != s8_frame.signature(1, b)


# -- the event stream ---------------------------------------------------------------------------------------------------

def stand(monkeypatch, asked=None):
    monkeypatch.setattr(s8_anzeige.threading.Thread, "start", lambda self: None)
    s = s8_anzeige.Stand(lambda *a: None)
    monkeypatch.undo()
    s.start = lambda fn: fn()
    if asked is not None:
        monkeypatch.setattr(s8_anzeige, "holen", lambda path, **k: asked[path])
    return s


def test_the_state_of_the_units_comes_with_the_first_picture_and_the_events(monkeypatch):
    s = stand(monkeypatch)
    assert s.fx_state() is None
    s.take({"a": "stand", "f": {"regler": {}, "fx": [None, {"einheit": 2, "art": 3, "beats": 2, "wet": 0.1, "an": 1}],
                                "fxZuweisung": [{"deck/1": True, "master": False}, {}, {}]}})
    units, channels = s.fx_state()
    assert units[1] is None and units[2]["art"] == 3 and channels == {1: {"deck/1"}, 2: set()}
    s.take({"a": "/e/fx", "f": {"einheit": 1, "art": 5, "beats": 4, "wet": 0.7, "param1": 0.2, "param2": 0.5, "param3": 0.5, "an": 0}})
    s.take({"a": "/e/fx/zuweisung", "f": {"einheit": 2, "kanal": "place/6", "an": 1}})
    s.take({"a": "/e/fx/zuweisung", "f": {"einheit": 1, "kanal": "deck/1", "an": 0}})
    s.take({"a": "/e/fx/zuweisung", "f": {"einheit": 3, "kanal": "pad/1", "an": 1}})   # unit 3 is not on the S8
    units, channels = s.fx_state()
    assert units[1]["art"] == 5 and channels == {1: set(), 2: {"place/6"}}


def test_after_a_restart_of_the_core_the_units_are_read_again(monkeypatch):
    s = stand(monkeypatch, asked={"/fx": [None, None], "/fx/zuweisung": [{}, {"deck/2": True}, {}]})
    s.take({"a": "stand", "f": {"regler": {}, "fx": [{"einheit": 1, "art": 3}, None], "fxZuweisung": [{"deck/1": True}, {}, {}]}})
    s.take({"a": "/e/neustart", "f": {"generation": 7}})
    assert s.fx_state() == ({1: None, 2: None}, {1: set(), 2: {"deck/2"}})
