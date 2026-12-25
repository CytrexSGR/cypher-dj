# The play grips of the side's deck: FREEZE held turns the pads into loop rolls and jumps, FLUX switches slip, SHIFT with the loop
# encoder moves the running loop. Fake reports and a fake page server: no device, no network, no core.
import pytest

import deck_page as deck_seite
import s8_fake
from test_s8_places import desk, pad_frames


def calls(g, *names):
    return [c for c in g.aufrufe if c[0] in names]


def hold(g, *pads, side="left"):
    g.tasten(f"{side}_freeze", *[f"{side}_pad_{p}" for p in pads])


@pytest.mark.parametrize("pad, length", [(1, 0.25), (2, 0.5), (3, 1), (4, 2)])
def test_a_pad_rolls_while_it_is_held(pad, length):
    g = desk()
    g.tasten()
    hold(g)
    hold(g, pad)
    hold(g)
    g.tasten()
    assert calls(g, "roll") == [("roll", (1, length)), ("roll", (1, 0))]
    assert calls(g, "hotcue") == [] and g.midi == []


def test_the_roll_goes_back_to_the_pad_still_held():
    g = desk()
    g.tasten()
    hold(g)
    hold(g, 1)
    hold(g, 1, 3)
    hold(g, 1)
    hold(g)
    assert [c[1][1] for c in calls(g, "roll")] == [0.25, 1, 0.25, 0]


def test_letting_freeze_go_ends_the_roll_and_the_pads_are_cues_again():
    g = desk()
    g.tasten()
    hold(g, 2)
    g.tasten("left_pad_2")          # FREEZE let go, the pad still down
    g.tasten()
    assert [c[1][1] for c in calls(g, "roll")] == [0.5, 0]
    g.druecke("left_pad_2")
    assert calls(g, "hotcue") == [("hotcue", (1, 2))]


def test_a_device_that_goes_away_ends_the_roll():
    g = desk()
    g.tasten()
    hold(g, 4)
    g.b.release_all()
    assert [c[1][1] for c in calls(g, "roll")] == [2, 0]
    assert g.b.sicht[1].freeze is False


@pytest.mark.parametrize("pad, beats", [(5, -16), (6, -4), (7, 4), (8, 16)])
def test_the_lower_pads_jump(pad, beats):
    g = desk()
    g.tasten()
    hold(g)
    hold(g, pad)
    hold(g)
    assert calls(g, "spulen") == [("spulen", (1, beats))] and calls(g, "roll") == []


def test_the_roll_stays_with_the_deck_it_started_on():
    g = desk()
    g.tasten()
    hold(g, 1)
    g.tasten("left_freeze", "left_pad_1", "left_screen_left_3")
    hold(g)
    assert calls(g, "roll") == [("roll", (1, 0.25)), ("roll", (1, 0))]
    hold(g, 2)
    assert calls(g, "roll")[-1] == ("roll", (3, 0.5))


def test_in_a_place_view_freeze_does_not_wake_the_pads():
    g = desk()
    g.druecke("left_screen_right_1")
    g.aufrufe.clear()
    g.tasten()
    hold(g)
    hold(g, 1)
    hold(g)
    assert calls(g, "roll", "spulen", "hotcue") == []


def test_the_pad_lights_show_the_held_layer():
    g = desk()
    g.tasten()
    plain = pad_frames(g)[0x80]
    hold(g)
    held = pad_frames(g)[0x80]
    assert held != plain and len({bytes(held[i * 3:i * 3 + 3]) for i in range(8)}) == 2, "rolls and jumps"
    hold(g, 1)
    assert pad_frames(g)[0x80][:3] != held[:3]


@pytest.mark.parametrize("side, deck", [("left", 1), ("right", 2)])
def test_flux_switches_slip_of_the_sides_deck(side, deck):
    g = desk()
    g.druecke(f"{side}_flux")
    assert [(c[0], c[1][0]) for c in calls(g, "flux")] == [("flux", deck)] and g.midi == []


def turn_loop_encoder(g, nibble, *held):
    g.tasten(*held)
    g.tasten(*held, nibble={1: nibble})


def test_shift_and_the_loop_encoder_move_the_running_loop_by_its_length():
    g = desk()
    g.b.stand["lage"] = {"decks": [{"deck": 1, "loop": {"start": 8, "laenge": 4}}]}
    turn_loop_encoder(g, 0x01, "left_shift")
    g.tasten("left_shift", nibble={1: 0x00})
    assert calls(g, "spulen") == [("spulen", (1, 4)), ("spulen", (1, -4))]
    assert calls(g, "loop_groesse") == [] and set(g.b.loop_groesse.values()) == {4}


def test_without_a_running_loop_shift_and_the_loop_encoder_do_nothing():
    g = desk()
    turn_loop_encoder(g, 0x01, "left_shift")
    assert calls(g, "spulen", "loop_groesse") == []


# -- through the page server ----------------------------------------------------------------------------------------------

def server(monkeypatch, slip):
    log = []

    def request(path, body=None, timeout=1.0):
        log.append((path, body))
        return {"an": slip} if body is None else {"ok": True}

    monkeypatch.setattr(deck_seite, "_anfrage", request)
    d = deck_seite.DeckSeite.__new__(deck_seite.DeckSeite)
    d.log = lambda *a: None
    return d, log


def test_a_roll_is_posted_on_the_quarter_beat(monkeypatch):
    d, log = server(monkeypatch, False)
    d._aktion("roll", 3, 0.5, None)
    assert log == [("/deck/roll", {"deck": 3, "laenge": 0.5, "raster": 0.25})]


@pytest.mark.parametrize("slip", [False, True])
def test_flux_posts_the_opposite_of_what_the_server_says_and_reports_back(monkeypatch, slip):
    d, log = server(monkeypatch, slip)
    done = []
    d._aktion("flux", 2, lambda: done.append(1), None)
    assert log == [("/deck/slip?deck=2", None), ("/deck/slip", {"deck": 2, "an": not slip})] and done == [1]


def test_the_map_has_no_row_the_play_grips_would_hit():
    rows = s8_fake.pult_rows()
    assert not [k for k in rows if k[0] == "note" and k[1] in (13, 14) and k[2] in (16, 18, 49)]


def test_letting_the_older_of_two_sides_rolls_go_ends_that_roll():
    g = desk(None)   # no live project: both sides show their own deck
    g.tasten()
    g.tasten("left_freeze")
    g.tasten("left_freeze", "left_pad_1")
    g.tasten("left_freeze", "left_pad_1", "right_freeze")
    g.tasten("left_freeze", "left_pad_1", "right_freeze", "right_pad_2")
    g.tasten("left_freeze", "right_freeze", "right_pad_2")   # the left pad first, the right roll is the newer one
    g.tasten("right_freeze", "right_pad_2")
    assert [c[1] for c in calls(g, "roll")] == [(1, 0.25), (2, 0.5), (1, 0)]
    g.tasten()
    assert [c[1] for c in calls(g, "roll")] == [(1, 0.25), (2, 0.5), (1, 0), (2, 0)]
