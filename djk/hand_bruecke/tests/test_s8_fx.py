# The beat FX of the S8 (s8_fx.py): the knobs above a screen, the four keys under them, the effect list and the mixer's FX keys,
# as a model against a page server in memory. No device, no network.
import json
import re
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import konsole  # noqa: E402
import s8_fx  # noqa: E402
from s8_fake import Refusal, Server  # noqa: E402


class Desk:
    """An Fx with a fake page server, a fake core state and a clock the test moves."""

    def __init__(self, units=None, channels=None, beat=None, known=True):
        self.units = {1: None, 2: None, **(units or {})}
        self.channels = {1: set(), 2: set(), **(channels or {})}
        self.known, self.t, self.beat = known, 100.0, beat
        self.server = Server({"/fx": {"ok": True}, "/fx/zuweisung": {"ok": True}})
        self.fx = s8_fx.Fx(lambda *a: None, anfrage=self.server, core=self.core, clock=lambda: (self.beat, 120.0, 4),
                           now=lambda: self.t, thread=False, start=lambda fn: fn())

    def core(self):
        return (self.units, self.channels) if self.known else None

    def later(self, seconds):
        self.t += seconds
        self.fx.work()

    def turn(self, side, nr, *positions):
        for v in positions:
            self.fx.dial(side, nr, v)
            self.fx.work()
            self.t += 0.1
            self.fx.work()

    def posted(self, path="/fx"):
        return [body for p, body in self.server.posts() if p == path]


def unit(**over):
    return dict(s8_fx.DEFAULT, **over)


FIELDS = {"einheit", "art", "beats", "wet", "param1", "param2", "param3", "an"}


def test_the_effect_names_are_the_ones_of_the_page():
    js = (Path(__file__).resolve().parents[2] / "ui" / "public" / "beat_fx_model.js").read_text(encoding="utf-8")
    page = [(int(a), name, param) for a, name, param in re.findall(r"art: (\d+), name: '([^']+)', param1: '([^']+)'", js)]
    assert [(art, long, param or "-") for art, _, long, param in s8_fx.ARTS] == page


def test_nothing_is_sent_while_the_state_of_the_units_is_unknown():
    d = Desk(known=False)
    d.turn(1, 1, 0, 127)
    d.fx.press_on(1)
    d.fx.bar(1)
    d.fx.here(1, 1)
    d.fx.select(1, 5)
    d.fx.toggle_channel(1, "deck/1")
    d.later(5)
    assert d.server.posts() == [] and d.fx.unit(1) is None


def test_a_unit_nobody_has_set_counts_as_the_default_of_the_page():
    d = Desk()
    assert d.fx.unit(1) == s8_fx.DEFAULT


def test_the_first_report_of_a_knob_only_learns_where_it_stands():
    d = Desk(units={1: unit(wet=0.5)})
    d.turn(1, 1, 127)
    assert d.server.posts() == []


def test_a_knob_picks_the_value_up_before_it_sends_and_every_post_carries_all_fields():
    d = Desk(units={1: unit(wet=0.5, art=2, beats=4, param1=0.25, an=1)})
    d.turn(1, 1, 0, 20, 40)
    assert d.posted() == [], "not yet at the value: nothing jumps"
    d.turn(1, 1, 80)
    assert [set(b) for b in d.posted()] == [FIELDS]
    body = d.posted()[-1]
    assert body["einheit"] == 1 and body["wet"] == round(80 / 127, 3)
    assert (body["art"], body["beats"], body["param1"], body["an"]) == (2, 4, 0.25, True)
    d.turn(1, 1, 10)
    assert d.posted()[-1]["wet"] == round(10 / 127, 3), "once picked up it follows"


def test_the_beats_knob_walks_the_ladder_after_pickup():
    d = Desk(units={2: unit(beats=1)})
    d.turn(2, 2, 0)
    for v in range(0, 128, 4):
        d.turn(2, 2, v)
    sent = [b["beats"] for b in d.posted()]
    assert sent and set(sent) <= set(s8_fx.BEATS)
    assert sent == sorted(sent) and sent[-1] == s8_fx.BEATS[-1] and sent[0] == 2, "nothing below the held value goes out"
    assert all(b["einheit"] == 2 for b in d.posted())


def test_a_value_the_knob_ladder_does_not_hold_is_picked_up_at_its_neighbour():
    d = Desk(units={1: unit(beats=3)})
    d.turn(1, 2, 0, 127)
    assert d.posted()[-1]["beats"] == s8_fx.BEATS[-1]


def test_the_third_knob_is_parameter_one_and_dead_for_an_effect_without():
    d = Desk(units={1: unit(art=1, param1=0.5)})
    d.turn(1, 3, 0, 127)
    assert d.posted()[-1]["param1"] == 1.0
    roll = Desk(units={1: unit(art=9)})
    roll.turn(1, 3, 0, 127, 0)
    assert roll.posted() == []


def test_at_most_fifteen_posts_in_a_second_and_the_last_position_wins():
    d = Desk(units={1: unit(wet=0.0)})
    d.fx.dial(1, 1, 0)
    for i in range(1, 101):
        d.fx.dial(1, 1, i)
        d.fx.work()
        d.t += 0.01
    d.later(0.2)
    assert 2 <= len(d.posted()) <= 16
    assert d.posted()[-1]["wet"] == round(100 / 127, 3)


def test_when_the_page_moves_the_value_under_a_resting_knob_it_is_picked_up_again():
    d = Desk(units={1: unit(wet=0.0)})
    d.turn(1, 1, 0, 30)
    n = len(d.posted())
    d.t += 2.0
    d.units[1] = unit(wet=0.9)
    d.turn(1, 1, 32, 34)
    assert len(d.posted()) == n, "no jump back to the knob"
    d.turn(1, 1, 120)
    assert d.posted()[-1]["wet"] == round(120 / 127, 3)


def test_while_the_hand_turns_a_late_echo_does_not_end_the_pickup():
    d = Desk(units={1: unit(wet=0.0)})
    d.turn(1, 1, 0, 40)
    d.units[1] = unit(wet=0.05)   # the echo of an earlier post
    d.turn(1, 1, 60)
    assert d.posted()[-1]["wet"] == round(60 / 127, 3)


def test_forget_makes_a_knob_learn_again():
    d = Desk(units={1: unit(wet=0.5)})
    d.turn(1, 1, 0, 80)
    n = len(d.posted())
    d.fx.forget(1)
    d.t += 2.0
    d.turn(1, 1, 10)   # moved in between, in another layer: no jump
    assert len(d.posted()) == n


def test_a_tap_on_fx_on_switches_the_unit_and_a_held_one_only_while_held():
    d = Desk(units={1: unit()})
    d.fx.press_on(1)
    d.later(0.05)
    d.fx.release_on(1)
    assert d.fx.unit(1)["an"] is True, "shown at once"
    d.later(1)
    assert [b["an"] for b in d.posted()] == [True]
    d.units[1] = unit(an=1)
    d.fx.press_on(1)
    d.later(0.05)
    d.fx.release_on(1)
    d.later(1)
    assert [b["an"] for b in d.posted()] == [True, False]
    d.units[1] = unit(an=0)
    d.fx.press_on(1)
    d.later(0.6)
    d.fx.release_on(1)
    d.later(1)
    assert [b["an"] for b in d.posted()][-2:] == [True, False]


def test_one_bar_starts_on_the_next_downbeat_and_ends_a_bar_later():
    d = Desk(units={1: unit()}, beat=5.0)   # 120 bpm: beat 8 is 1.5 s away, a bar lasts 2 s
    d.fx.bar(1)
    d.fx.work()
    assert d.fx.bar_state(1) == "waiting" and d.posted() == []
    d.later(1.3)
    assert d.posted() == []
    d.later(0.2)
    assert [b["an"] for b in d.posted()] == [True] and d.fx.bar_state(1) == "running"
    d.later(1.8)
    assert len(d.posted()) == 1
    d.later(0.2)
    assert [b["an"] for b in d.posted()] == [True, False] and d.fx.bar_state(1) is None


def test_one_bar_a_second_press_takes_it_back_and_a_running_unit_ignores_it():
    d = Desk(units={1: unit()}, beat=5.0)
    d.fx.bar(1)
    d.fx.bar(1)
    d.later(10)
    assert d.posted() == [] and d.fx.bar_state(1) is None
    d.units[1] = unit(an=1)
    d.fx.bar(1)
    d.later(10)
    assert d.posted() == [] and d.fx.bar_state(1) is None


def test_fx_on_during_one_bar_ends_the_bar():
    d = Desk(units={1: unit()}, beat=7.9)
    d.fx.bar(1)
    d.later(0.2)
    assert d.fx.bar_state(1) == "running"
    d.fx.press_on(1)
    d.later(10)
    assert [b["an"] for b in d.posted()] == [True, False] and d.fx.bar_state(1) is None


def test_one_bar_without_a_clock_says_so():
    d = Desk(units={1: unit()}, beat=None)
    d.fx.bar(1)
    d.fx.work()
    assert d.posted() == [] and d.fx.notice(1) == "1 BAR: no clock"
    d.later(5)
    assert d.fx.notice(1) is None and d.posted() == []


def test_fx_here_puts_the_unit_on_the_shown_place_and_takes_it_off_the_others():
    d = Desk(channels={1: {"deck/1", "master"}, 2: {"deck/2"}})
    d.fx.here(1, 6)
    d.fx.work()
    sent = d.posted("/fx/zuweisung")
    strip = konsole.PLACE_STRIPS[konsole.PLACE_LETTERS.index("F")]
    assert sent[0] == {"einheit": 1, "kanal": strip, "an": True}, "the new place first: the effect keeps sounding"
    assert sorted((b["kanal"], b["an"]) for b in sent[1:]) == [("deck/1", False), ("master", False)]
    assert d.fx.channels(1) == {strip} and d.fx.channels(2) == {"deck/2"}


def test_a_refused_assignment_is_named_and_not_shown_as_done():
    d = Desk(channels={1: {"deck/1"}})
    d.server.routes["/fx/zuweisung"] = Refusal(409, fehler="ausserhalb_bereich")
    d.fx.here(1, 5)
    assert d.fx.channels(1) == {"deck/1"}
    assert d.fx.notice(1) == "FX1: not assigned, ausserhalb_bereich"


def test_a_mixer_key_switches_its_unit_on_its_channel():
    d = Desk(channels={2: {"deck/2"}})
    d.fx.toggle_channel(2, "deck/2")
    d.later(2)
    d.fx.toggle_channel(1, "pad/1")
    assert d.posted("/fx/zuweisung") == [{"einheit": 2, "kanal": "deck/2", "an": False}, {"einheit": 1, "kanal": "pad/1", "an": True}]


def test_the_list_picks_the_effect_and_keeps_the_rest():
    d = Desk(units={2: unit(beats=4, wet=0.2, an=1)})
    d.fx.select(2, 5)
    d.fx.work()
    assert d.posted() == [{"einheit": 2, "art": 5, "beats": 4, "wet": 0.2, "param1": 0.5, "param2": 0.5, "param3": 0.5, "an": True}]
    assert d.fx.unit(2)["art"] == 5


def test_a_gone_device_ends_a_held_effect_and_a_waiting_bar_but_lets_a_running_one_end():
    d = Desk(units={1: unit(), 2: unit()}, beat=7.9)
    d.fx.press_on(1)
    d.fx.bar(2)
    d.fx.work()
    d.later(0.5)
    d.fx.release(1)
    d.fx.release(2)
    d.later(10)
    assert [(b["einheit"], b["an"]) for b in d.posted()] == [(1, True), (2, True), (1, False), (2, False)]


def test_a_server_that_does_not_answer_is_named():
    d = Desk(units={1: unit()})

    def down(path, body):
        raise OSError("refused")

    d.server.routes["/fx"] = down
    d.fx.press_on(1)
    d.fx.work()
    assert d.fx.notice(1) == "FX1: no answer"
    assert d.fx.unit(1)["an"] is False, "what the core never got is not shown"


def test_pult_json_has_no_row_left_for_the_dead_send_knobs():
    rows = json.loads((Path(__file__).resolve().parents[2] / "config" / "controller" / "pult.json").read_text())["eintraege"]
    targets = [e["ziel"] for e in rows]
    for dead in ("fx/1/notenwert", "fx/1/rueckkopplung", "fx/1/rueckweg", "fx/2/notenwert", "fx/2/rueckkopplung"):
        assert dead not in targets, dead
    assert targets.count("fx/2/rueckweg") == 1 and "color/param" in targets and "duck/tiefe" in targets
    assert len(rows) == 505   # 504 and the practice key (2026-12-24)
