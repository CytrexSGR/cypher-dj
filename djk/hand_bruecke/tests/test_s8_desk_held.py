# What the S8 must not do on a side that works on a machine or SEQ deck: move a level or a mute the page has changed meanwhile,
# act on a dark key, or light a key that changes nothing one could hear. Fake reports and page server: no device, no network.
import copy

import pytest

import s8_deckkeys
import s8_desk
import s8_lights
import s8_places
from test_s8_desk import (E, F, but_shift, deck_of_patterns, desk, lage, lamps, machine, mixes, move, project,  # noqa: F401
                          shift_play, turn_loop, with_faders)


def unit(g, n=1):
    return g.studio.page_machines[1]["kanal"][str(n)]


def strip(g, n=0, kind="machine"):
    return g.b.desk.view(1, kind, g.studio)["slots"][n]


def written(g):
    """A desk whose hand has just written a level: fader 1 met 0 dB and moved on."""
    g = with_faders(g)
    move(g, 1, s8_desk.level_v7(0.0))
    move(g, 1, 90)
    g.later(s8_desk.GAP_S)
    move(g, 1, 90)
    assert mixes(g), "the hand holds the level"
    g.server.calls.clear()
    return g


# -- a level or mute the page changed meanwhile ---------------------------------------------------------------------------

@pytest.mark.parametrize("stale", [False, True])
@pytest.mark.parametrize("after", [0.05, 1.0])
def test_a_fader_step_after_the_page_moved_the_level_writes_nothing(stale, after):
    g = written(desk({1: machine(db=0.0)}))
    g.later(after)
    if stale:   # the screen loop has not read it yet
        g.studio.page_apart()
    unit(g)["fader_db"] = -60.0
    move(g, 1, 91)
    g.later(1.0)
    move(g, 1, 92)
    g.later(1.0)
    assert mixes(g) == [] and unit(g)["fader_db"] == -60.0
    assert strip(g)["db"] == -60.0, "the screen says what the studio holds"


def test_the_hand_takes_the_moved_level_over_once_it_meets_it():
    g = written(desk({1: machine(db=0.0)}))
    g.studio.page_apart()
    unit(g)["fader_db"] = -20.0
    move(g, 1, 91)
    g.later(1.0)
    meet = s8_desk.level_v7(-20.0)
    move(g, 1, meet)
    g.later(1.0)
    move(g, 1, meet - 5)
    g.later(1.0)
    assert unit(g)["fader_db"] == round(s8_desk.level_db(meet - 5), 2)


def test_a_seq_level_the_page_moved_is_left_alone():
    g = written(desk(seqs={5: deck_of_patterns(2)}, levels={"s1": 0.0, "s2": 0.0}, show=E))
    g.studio.page_apart()
    g.studio.page_levels["s1"] = -60.0
    move(g, 1, 91)
    g.later(1.0)
    assert mixes(g) == [] and g.studio.page_levels["s1"] == -60.0
    assert strip(g, kind="seq")["db"] == -60.0


def test_the_level_of_a_unit_that_is_gone_is_not_written():
    g = written(desk({1: machine(units=("kick",), db=0.0)}))
    g.studio.page_apart()
    g.studio.page_machines[1]["spuren"][0]["spur_id"] = "another"
    move(g, 1, 91)
    g.later(1.0)
    assert mixes(g) == []


def test_the_screen_follows_the_page_at_once_after_the_hand():
    g = written(desk({1: machine(db=0.0)}))
    assert strip(g)["db"] == pytest.approx(s8_desk.level_db(90), abs=s8_desk.SAME_DB)
    unit(g)["fader_db"] = -12.0
    assert strip(g)["db"] == -12.0


def test_a_slow_read_of_the_screen_loop_does_not_take_the_written_level_back():
    g = with_faders(desk({1: machine(db=-200.0)}))
    g.studio.page_apart()
    move(g, 1, 40)
    g.later(0.5)
    assert unit(g)["fader_db"] == round(s8_desk.level_db(40), 2)
    assert strip(g)["db"] == pytest.approx(s8_desk.level_db(40), abs=0.01)
    move(g, 1, 60)
    g.later(0.5)
    assert unit(g)["fader_db"] == round(s8_desk.level_db(60), 2)


@pytest.mark.parametrize("stale", [False, True])
def test_on_after_the_page_opened_the_unit_mutes_it(stale):
    g = desk({1: machine()})
    g.druecke("left_on_1")
    assert unit(g)["mute"] is True and lamps(g)["on_1"] is False
    g.later(0.5)
    if stale:
        g.studio.page_apart()
    unit(g)["mute"] = False
    if not stale:
        assert lamps(g)["on_1"] is True, "the lamp says what the studio holds"
    g.druecke("left_on_1")
    g.later(1.0)
    assert mixes(g)[-1][1]["mute"] is True and unit(g)["mute"] is True


def test_on_after_the_page_opened_a_pattern_mutes_it():
    g = desk(seqs={5: deck_of_patterns()}, show=E)
    g.druecke("left_on_1")
    g.studio.page_apart()
    g.studio.page_seqs[5]["folgen"][0]["stumm"] = False
    g.later(0.5)
    g.druecke("left_on_1")
    g.later(1.0)
    assert g.studio.page_seqs[5]["folgen"][0]["stumm"] is True


def test_two_presses_before_the_write_leave_the_unit_as_it_was():
    g = desk({1: machine()})
    g.b.desk.written[1, "kick"] = 0.0   # a write a moment ago: the next one waits
    g.druecke("left_on_1")
    g.druecke("left_on_1")
    g.later(1.0)
    assert mixes(g) == [] and unit(g)["mute"] is False and strip(g)["mute"] is False


# -- a dark key does nothing ----------------------------------------------------------------------------------------------

@pytest.mark.parametrize("transport", [False, True])
def test_dark_play_of_a_seq_deck_without_a_pattern_touches_nothing(transport):
    g = desk(seqs={5: deck_of_patterns(0)}, show=E)
    g.studio.transport = transport
    assert g.b.desk.view(1, "seq", g.studio)["state"] == "empty" and lamps(g)["play"] is None
    g.druecke("left_play")
    shift_play(g)
    g.later(5.0)
    assert g.server.posts() == []


def test_flux_is_dark_and_dead_on_an_empty_deck():
    g = desk()
    assert lamps(g)["flux"] is None
    g.druecke("left_flux")
    assert not [a for a in g.aufrufe if a[0] == "flux"]


def test_flux_that_is_still_on_is_lit_and_can_be_switched_off():
    g = desk()
    g.studio.slip_on = lambda deck: True
    g.studio.slip_changed = lambda deck: None
    assert lamps(g)["flux"] is True
    g.druecke("left_flux")
    assert [a[1][0] for a in g.aufrufe if a[0] == "flux"] == [1]


def test_flux_of_a_deck_with_a_track_is_as_before():
    g = desk(decks=lage(1))
    assert lamps(g)["flux"] is False
    g.druecke("left_flux")
    assert [a[1][0] for a in g.aufrufe if a[0] == "flux"] == [1]


# -- a lit or dim lamp changes something ----------------------------------------------------------------------------------

def test_a_unit_without_a_note_has_a_dark_on_key_that_does_nothing():
    entry = machine(units=("kick", "hat", "clap"))
    entry["spuren"][1]["zellen"] = [None] * 16          # no cell at all
    g = desk({1: entry})
    g.studio.silent = {"clap"}                          # a cell, but no note in it
    levels = lamps(g)
    assert [levels[f"on_{n}"] for n in range(1, 5)] == [True, None, None, None]
    g.druecke("left_on_2")
    g.druecke("left_on_3")
    g.later(1.0)
    assert mixes(g) == []


def test_a_muted_unit_without_a_note_can_still_be_opened():
    entry = machine(units=("kick",), muted=(1,))
    entry["spuren"][0]["zellen"] = [None] * 16
    g = desk({1: entry})
    assert lamps(g)["on_1"] is False, "dim: a press does something"
    g.druecke("left_on_1")
    assert unit(g)["mute"] is False


def test_a_pattern_without_a_note_has_a_dark_on_key():
    g = desk(seqs={5: deck_of_patterns(2)}, show=E)
    g.studio.silent = {"s2"}
    levels = lamps(g)
    assert (levels["on_1"], levels["on_2"]) == (True, None)


def test_the_loop_knob_and_its_ring_are_dead_on_an_empty_deck_that_shows_nothing_to_play():
    g = desk(show="left_screen_right_4")   # H, empty
    assert lamps(g)["loop_ring"] is None and lamps(g)["loop"] is None
    turn_loop(g, 1)
    assert g.aufrufe == [], "no new loop size goes anywhere"


def test_the_pads_of_an_empty_deck_without_anything_shown_are_dark():
    g = desk({1: {}}, decks=lage())
    g.b.stand["session"] = {"container": [{"buchstabe": b, "typ": "leer", "name": ""} for b in "ABCDEFGH"]}
    g.b.sicht[1].show(1, None)
    g.b.sicht[1].place = 1
    g.b.stand["session"]["container"][0]["typ"] = "track"
    assert s8_lights.pad_colours(g.b, 1) == [(0, 0, 0)] * 8


# -- a page write that is still in progress while the hand writes ----------------------------------------------------------

def writing(kind):
    """A hand that has just written a level of a machine unit or a SEQ pattern."""
    if kind == "machine":
        return written(desk({1: machine(db=0.0)}))
    return written(desk(seqs={5: deck_of_patterns(2)}, levels={"s1": 0.0, "s2": 0.0}, show=E))


def page_level(g, kind):
    return unit(g)["fader_db"] if kind == "machine" else g.studio.page_levels["s1"]


@pytest.mark.parametrize("kind", ["machine", "seq"])
def test_a_page_level_that_lands_between_the_read_and_the_write_is_not_overwritten(kind):
    g = writing(kind)
    g.later(1.0)
    g.studio.page_apart()
    path = "/maschine/stand" if kind == "machine" else "/proj/aktuell"
    answer = g.server.routes[path]

    def read_then_the_page_writes(p, body):
        before = copy.deepcopy(answer(p, body))
        if kind == "machine":
            unit(g)["fader_db"] = -30.0
        else:
            g.studio.page_levels["s1"] = -30.0
        return before

    g.server.routes[path] = read_then_the_page_writes
    move(g, 1, 91)
    g.later(1.0)
    g.server.routes[path] = answer
    assert page_level(g, kind) == -30.0, "the page wins"
    assert strip(g, kind=kind)["db"] == -30.0
    move(g, 1, 92)
    g.later(1.0)
    assert page_level(g, kind) == -30.0, "the hand has to meet it anew"
    meet = s8_desk.level_v7(-30.0)
    move(g, 1, meet)
    g.later(1.0)
    move(g, 1, meet - 5)
    g.later(1.0)
    assert page_level(g, kind) == round(s8_desk.level_db(meet - 5), 2)


# -- the hand's own writes never stop the hand -----------------------------------------------------------------------------

def test_a_fast_hand_loses_no_last_value():
    g = written(desk({1: machine(db=0.0)}))
    g.studio.page_apart()   # the screen loop still shows the level written a moment ago
    for v7 in [*range(91, 128), *range(126, 91, -1)] * 2:   # far more positions than writes, none of them the one shown
        move(g, 1, v7)
    g.later(s8_desk.GAP_S)
    move(g, 1, 110)
    move(g, 1, 111)
    g.later(1.0)
    assert unit(g)["fader_db"] == round(s8_desk.level_db(111), 2)


def test_a_reading_from_before_the_hands_own_writes_does_not_stop_the_hand():
    g = written(desk({1: machine(db=0.0)}))
    g.studio.page_apart()
    g.studio.machines[1]["kanal"]["1"]["fader_db"] = -25.0   # an old answer that arrives late
    move(g, 1, 91)
    g.later(1.0)
    move(g, 1, 92)
    g.later(1.0)
    assert unit(g)["fader_db"] == round(s8_desk.level_db(92), 2)


# -- a dark PLAY, CUE or LOOP of an empty deck, wherever the side looks ----------------------------------------------------

@pytest.mark.parametrize("show", ["left_screen_left_3", "left_screen_right_3", "left_screen_right_4", "left_deck"])
def test_dark_play_cue_and_loop_of_an_empty_deck_send_nothing(show):
    g = desk()
    g.druecke(show)   # a track place, a stream, an empty place, the loop player
    lit = lamps(g)
    assert lit["play"] is lit["cue"] is lit["loop"] is None
    g.midi.clear()
    g.aufrufe.clear()
    g.server.calls.clear()
    for key in ("left_play", "left_cue", "left_loop", "left_loop_press"):
        g.druecke(key)
        g.druecke("left_shift", key)
    g.later(1.0)
    assert but_shift(g) == [] and g.server.posts() == []
    assert not [a for a in g.aufrufe if a[0] in ("loop", "to_start")]


def test_play_cue_and_loop_of_a_deck_with_a_track_act():
    g = desk(decks=lage(1))
    for keys in (("left_play",), ("left_cue",), ("left_loop",), ("left_shift", "left_cue")):
        g.druecke(*keys)
    assert [m[1] for m in but_shift(g) if m[0] & 0xF0 == 0x90] == [s8_deckkeys.NOTE_PLAY, s8_deckkeys.NOTE_CUE]
    assert [a[0] for a in g.aufrufe if a[0] in ("loop", "to_start")] == ["loop", "to_start"]


# -- a SEQ deck whose patterns hold no note --------------------------------------------------------------------------------

def test_a_seq_deck_without_a_note_has_a_dark_play_that_does_nothing():
    g = desk(seqs={5: deck_of_patterns(2)}, show=E)
    g.studio.silent = {"s1", "s2"}
    assert g.b.desk.view(1, "seq", g.studio)["state"] == "no_notes" and lamps(g)["play"] is None
    g.druecke("left_play")
    shift_play(g)
    g.later(5.0)
    assert g.server.posts() == []


def test_a_running_seq_deck_whose_notes_are_gone_can_still_be_stopped():
    g = desk(seqs={5: deck_of_patterns(2)}, show=E)
    g.studio.silent, g.studio.transport = {"s1", "s2"}, True
    g.server.routes["/proj/aktuell"] = lambda p, b: dict(project(g.studio), kern={"status": s8_places.RUNNING[0]})
    assert g.b.desk.view(1, "seq", g.studio)["state"] == "running" and lamps(g)["play"] is True
    g.druecke("left_play")
    g.later(5.0)
    assert [(p, b["befehle"][0]["mute"]) for p, b in g.server.posts()] == [("/proj/aendern", True)]
