# A SEQ deck on the S8: the pads mute and unmute its patterns, on the next bar while the transport runs. Model first, then the bridge
# with fake reports and a fake page server: no device, no network, no core.
from types import SimpleNamespace

import pytest

import s8_fake
import s8_places


def pattern(nr, muted=False):
    return {"spur_id": f"s{nr}", "name": f"p{nr}", "stumm": muted, "editierbar": True, "laenge_beats": 4, "zeilen": []}


def deck(count=4, muted=(4,)):
    return {"gruppe_id": "g5", "folgen": [pattern(n, n in muted) for n in range(1, count + 1)]}


SESSION = {"container": [{"buchstabe": b, "typ": t, "name": ""} for b, t in (
    ("A", "track"), ("B", "track"), ("C", "track"), ("D", "track"), ("E", "seq"), ("F", "leer"), ("G", "leer"), ("H", "leer"))]}


def desk(seq):
    g = s8_fake.Geraet()
    g.b.stand["session"] = SESSION
    g.server.routes.update({"/seq/stand": {str(n): seq if n == 5 else None for n in range(1, 9)}, "/seq/befehle": {"rev": 8}})
    g.b.stand["studio"] = SimpleNamespace(seq_platz=lambda n: seq if n == 5 else None, has_stems=lambda d: None,
                                          deck_fields=lambda d: None)
    g.druecke("left_screen_right_1")
    return g


def mute(spur, on):
    return ("/seq/befehle", {"platz": 5, "label": "S8 mute" if on else "S8 unmute",
                             "befehle": [{"befehl": "spur_aendern", "spur_id": spur, "mute": on}]})


# -- the model ----------------------------------------------------------------------------------------------------------

def test_the_pads_of_a_page_are_its_patterns():
    pads = s8_places.seq_pads(deck(), 0, {})
    assert [p and p["state"] for p in pads] == ["on", "on", "on", "muted", None, None, None, None]
    assert s8_places.seq_pads(deck(count=10), 1, {})[1]["nr"] == 10
    assert s8_places.seq_pads(None, 0, {}) == [None] * 8


def test_a_change_that_waits_for_the_bar_is_marked():
    pads = s8_places.seq_pads(deck(), 0, {"s1": True, "s4": False})
    assert [p["state"] for p in pads[:4]] == ["muting", "on", "on", "unmuting"]


@pytest.mark.parametrize("count, pages", [(0, 1), (1, 1), (8, 1), (9, 2), (20, 3)])
def test_the_pages_follow_the_number_of_patterns(count, pages):
    assert s8_places.pages("seq", deck(count=count)) == pages
    assert s8_places.pages("machine", None) == 2


@pytest.mark.parametrize("beat, per_bar, wait", [(0.5, 4, 1.70), (3.9, 4, 0.0), (4.0, 4, 1.95), (5.0, 3, 0.45), (None, 4, 0.0)])
def test_the_change_is_sent_just_before_the_next_one(beat, per_bar, wait):
    assert s8_places.seconds_to_bar(beat, 120.0, per_bar) == pytest.approx(wait, abs=1e-6)


# -- the pads -----------------------------------------------------------------------------------------------------------

def test_a_pad_mutes_its_pattern_at_once_while_the_transport_stands():
    g = desk(deck())
    g.druecke("left_pad_1")
    g.druecke("left_pad_4")
    assert g.server.posts() == [mute("s1", True), mute("s4", False)]
    assert g.midi == [] and g.aufrufe == []


def test_while_the_transport_runs_the_change_waits_for_the_bar():
    g = desk(deck())
    g.beat = 2.0
    g.druecke("left_pad_2")
    assert g.server.posts() == [] and g.b.places.pending(5) == {"s2": True}
    g.later(0.9)
    assert g.server.posts() == []
    g.later(0.1)
    assert g.server.posts() == [mute("s2", True)] and g.b.places.pending(5) == {}


def test_a_second_press_before_the_bar_takes_it_back():
    g = desk(deck())
    g.beat = 2.0
    g.druecke("left_pad_2")
    g.druecke("left_pad_2")
    g.later(3.0)
    assert g.server.posts() == [] and g.b.places.pending(5) == {}


def test_a_pad_without_a_pattern_does_nothing():
    g = desk(deck())
    g.druecke("left_pad_8")
    assert g.server.posts() == []


def test_browse_turns_the_pages_of_a_long_deck():
    g = desk(deck(count=10))
    g.b.keys.quiet_until = 0.0
    g.tasten(nibble={1: 1 << 4})
    g.tasten("left_pad_2", nibble={1: 1 << 4})
    assert g.server.posts() == [mute("s10", True)]


def test_one_page_has_nothing_to_turn_to():
    g = desk(deck())
    g.b.keys.quiet_until = 0.0
    g.tasten(nibble={1: 3 << 4})
    assert g.b.places.page(1) == 0 and not g.b.library.is_open(1)


def test_a_refused_change_is_named():
    g = desk(deck())
    g.server.routes["/seq/befehle"] = s8_fake.Refusal(409, fehler="rev_veraltet")
    g.druecke("left_pad_1")
    assert g.b.places.notice(1) == "E: not muted, the project changed"


def test_freeze_does_nothing_on_a_seq_deck():
    g = desk(deck())
    g.tasten("left_freeze")
    g.tasten()
    assert g.server.posts() == [] and g.aufrufe == []
