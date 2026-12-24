# A drum machine on the S8: the pads start its patterns, FREEZE held is the fill, SHIFT + PLAY starts and stops the shown machine.
# Model first, then the bridge with fake reports and a fake page server: no device, no network, no core.
import pytest

import s8_fake
import s8_places


def cell(nr, farbe=3, beats=4):
    return {"id": f"c{nr}", "name": f"p{nr}", "farbe": farbe, "laenge_beats": beats}


def track(filled, muster=None, name="kick"):
    return {"spur_id": name, "name": name, "lauf": {"muster": muster, "ab_beat": 0, "wartend": None},
            "zellen": [cell(n, farbe=n) if n in filled else None for n in range(1, 17)]}


def machine(filled=(1, 2, 3, 9), muster=None, wartend=None):
    return {"typ": "rawline", "raster": "takt", "fill": 0, "spuren": [track(filled, muster, "kick"), track((1,), None, "hat")],
            "lauf": {"muster": muster, "ab_beat": 0, "wartend": wartend, "durchlauf": None, "aendert": False}}


def stand(**places):
    """GET /maschine/stand: every place, the machines given as p1=..., p6=..."""
    return {str(n): places.get(f"p{n}") for n in range(1, 9)}


def session(**kinds):
    types = {"A": "track", "B": "track", "C": "track", "D": "track", "E": "seq", "F": "maschine", "G": "strudel", "H": "leer"}
    types.update(kinds)
    return {"container": [{"buchstabe": b, "typ": t, "name": ""} for b, t in types.items()]}


def desk(machines, kinds=None, show="left_screen_right_2"):
    g = s8_fake.Geraet()
    g.b.stand["session"] = kinds or session()
    g.server.routes.update({"/maschine/stand": machines, "/maschine/start": {"ok": True}, "/maschine/stopp": {"ok": True},
                            "/maschine/fill": {"ok": True}})
    if show:
        g.druecke(show)
    return g


def browse(g, side, steps):
    """Turn the BROWSE encoder of a side by `steps` detents."""
    byte = 1 if side == "left" else 2
    now = g.alt1[byte] >> 4
    g.b.keys.quiet_until = 0.0
    g.tasten(nibble={byte: ((now + steps) % 16) << 4})


def press(g, name):
    """Press and let go `name` with the encoders where they stand."""
    where = {1: g.alt1[1], 2: g.alt1[2]}
    g.tasten(name, nibble=where)
    g.tasten(nibble=where)


# -- the model ----------------------------------------------------------------------------------------------------------

def test_the_pads_of_a_page_are_its_patterns():
    pads = s8_places.machine_pads(machine(filled=(1, 2, 3, 9), muster=3), 0)
    assert [p and p["state"] for p in pads] == ["filled", "filled", "playing", None, None, None, None, None]
    assert [p["nr"] for p in pads if p] == list(range(1, 4))
    page = s8_places.machine_pads(machine(filled=(1, 9), muster=None), 1)
    assert page[0]["nr"] == 9 and page[1] is None


def test_a_pattern_that_waits_is_marked():
    pads = s8_places.machine_pads(machine(muster=1, wartend={"muster": 2, "ab_beat": 16}), 0)
    assert [p["state"] for p in pads[:3]] == ["playing", "waiting", "filled"]


def test_the_colour_of_a_pad_is_the_colour_of_its_pattern():
    import s8_loopdeck
    pads = s8_places.machine_pads(machine(), 0)
    assert pads[1]["colour"] == s8_loopdeck.PALETTE[2]


def test_no_machine_no_pads():
    assert s8_places.machine_pads(None, 0) == [None] * 8


# -- the pads -----------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("place, key", [(6, "left_screen_right_2"), (1, "left_screen_left_1")])
def test_a_pad_starts_its_pattern_on_every_place(place, key):
    g = desk(stand(**{f"p{place}": machine()}), kinds=session(**{"ABCDEFGH"[place - 1]: "maschine"}), show=key)
    g.druecke("left_pad_2")
    assert g.server.posts() == [("/maschine/start", {"platz": place, "muster": 2})]
    assert g.midi == [] and g.aufrufe == [], "no cue, no note"


def test_an_empty_pad_sends_nothing():
    g = desk(stand(p6=machine()))
    g.druecke("left_pad_5")
    assert g.server.posts() == [], "a start of an empty pattern would stop the machine"


def test_the_pad_asks_what_the_machine_holds_now():
    g = desk(stand(p6=machine(filled=(1,))))
    g.server.routes["/maschine/stand"] = stand(p6=machine(filled=(1, 4)))
    g.druecke("left_pad_4")
    assert g.server.posts() == [("/maschine/start", {"platz": 6, "muster": 4})]


def test_browse_turns_to_patterns_nine_to_sixteen_and_a_new_place_starts_at_one():
    g = desk(stand(p6=machine()))
    browse(g, "left", 1)
    press(g, "left_pad_1")
    assert g.server.posts() == [("/maschine/start", {"platz": 6, "muster": 9})]
    assert not g.b.library.is_open(1), "BROWSE turns pages here, it opens no list"
    browse(g, "left", 3)
    assert g.b.places.page(1) == 1, "two pages"
    browse(g, "left", -5)
    assert g.b.places.page(1) == 0
    browse(g, "left", 1)
    press(g, "left_screen_right_2")
    assert g.b.places.page(1) == 0


def test_without_a_live_project_nothing_is_sent():
    g = desk(stand(p6=machine()))
    g.b.stand["session"] = "no_project"
    g.druecke("left_pad_1")
    assert g.server.posts() == []


def test_a_refused_start_is_named():
    g = desk(stand(p6=machine()))
    g.server.routes["/maschine/start"] = s8_fake.Refusal(409, fehler="kein_kern")
    g.druecke("left_pad_1")
    assert g.b.places.notice(1) == "F: not started, no answer from the core"


# -- FILL ---------------------------------------------------------------------------------------------------------------

def test_freeze_held_is_the_fill():
    g = desk(stand(p6=machine()))
    g.tasten("left_freeze")
    assert g.server.posts() == [("/maschine/fill", {"platz": 6, "an": 1})]
    g.tasten()
    assert g.server.posts()[1:] == [("/maschine/fill", {"platz": 6, "an": 0})]
    assert g.aufrufe == [], "no loop roll"


def test_the_fill_ends_on_its_place_even_when_the_view_changed():
    g = desk(stand(p6=machine()))
    g.tasten("left_freeze")
    g.tasten("left_freeze", "left_screen_left_1")
    g.tasten()
    assert g.server.posts() == [("/maschine/fill", {"platz": 6, "an": 1}), ("/maschine/fill", {"platz": 6, "an": 0})]


def test_the_fill_ends_when_the_s8_goes_away():
    g = desk(stand(p6=machine()))
    g.tasten("left_freeze")
    g.b.release_all()
    g.b.places.work()
    assert g.server.posts()[-1] == ("/maschine/fill", {"platz": 6, "an": 0})


def test_the_fill_stays_while_the_other_side_holds_the_same_place():
    g = desk(stand(p6=machine()))
    g.druecke("right_screen_right_2")
    g.tasten("left_freeze")
    g.tasten("left_freeze", "right_freeze")
    g.tasten("right_freeze")
    assert [b["an"] for _, b in g.server.posts()] == [1, 1]
    g.tasten()
    assert [b["an"] for _, b in g.server.posts()] == [1, 1, 0]


# -- SHIFT + PLAY -------------------------------------------------------------------------------------------------------

def shift_play(g, side="left"):
    g.tasten(f"{side}_shift")
    g.tasten(f"{side}_shift", f"{side}_play")
    g.tasten(f"{side}_shift")
    g.tasten()


def test_shift_play_stops_the_shown_machine():
    g = desk(stand(p6=machine(muster=2)))
    shift_play(g)
    assert g.server.posts() == [("/maschine/stopp", {"platz": 6})]
    assert [m for m in g.midi if m[1] == 10] == [], "the deck gets no PLAY"


def test_shift_play_starts_the_pattern_that_played_last():
    g = desk(stand(p6=machine()))
    g.druecke("left_pad_3")
    shift_play(g)
    assert g.server.posts()[-1] == ("/maschine/start", {"platz": 6, "muster": 3})


def test_shift_play_after_its_stop_brings_the_same_pattern_back():
    g = desk(stand(p6=machine(muster=2)))
    shift_play(g)
    g.server.routes["/maschine/stand"] = stand(p6=machine())
    shift_play(g)
    assert g.server.posts()[-1] == ("/maschine/start", {"platz": 6, "muster": 2})


def test_shift_play_starts_the_first_pattern_of_a_machine_that_never_ran():
    g = desk(stand(p6=machine(filled=(3, 4))))
    g.server.routes["/maschine/stand"] = stand(p6=dict(machine(), spuren=[track((3, 4))]))
    shift_play(g)
    assert g.server.posts() == [("/maschine/start", {"platz": 6, "muster": 3})]


def test_a_machine_without_a_pattern_is_not_started():
    g = desk(stand(p6=dict(machine(), spuren=[track(())])))
    shift_play(g)
    assert g.server.posts() == []


def test_play_without_shift_stays_with_the_deck():
    g = desk(stand(p6=machine(muster=2)))
    g.druecke("left_play")
    assert g.midi[0] == bytes([0x9C, 10, 127]) and g.server.posts() == []


def test_shift_play_on_the_deck_view_goes_to_the_core_as_ever():
    g = desk(stand(p6=machine()), show=None)
    shift_play(g)
    assert bytes([0x9C, 10, 127]) in g.midi and g.server.posts() == []
