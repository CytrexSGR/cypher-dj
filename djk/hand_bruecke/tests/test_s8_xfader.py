# The crossfader switches at the front of the S8 set the crossfader side of their channel. They are sliding switches: a position
# that is held when the S8 is claimed is not a press, only a change is sent. Fake reports, no device, no network.
import pytest

import deck_page as deck_seite
import konsole
import s8_fake
import s8_map as K

STRIPS = dict(zip(K.MIX, konsole.PLACE_STRIPS))
A, THRU, B = 0, 1, 2


def switch(side, letter):
    return f"xfader_assign_{side}_{letter}"


def test_positions_held_at_the_claim_send_nothing():
    g = s8_fake.Geraet()
    held = (switch("left", "a"), switch("right", "b"), switch("left", "c"))
    g.tasten(*held)
    g.tasten(*held)
    assert g.aufrufe == [] and g.midi == []


@pytest.mark.parametrize("letter", list(K.MIX))
def test_a_move_sends_the_new_side_of_that_channel(letter):
    g = s8_fake.Geraet()
    g.tasten()
    g.tasten(switch("left", letter))
    g.tasten()
    g.tasten(switch("right", letter))
    g.tasten(switch("right", letter))
    g.tasten()
    strip = STRIPS[letter]
    assert g.aufrufe == [("crossfader_side", (strip, side)) for side in (A, THRU, B, THRU)]
    assert g.midi == [], "nothing goes to the core as MIDI: those notes are solo rows"


def test_a_held_position_that_moves_is_sent():
    g = s8_fake.Geraet()
    g.tasten(switch("left", "a"))
    g.tasten(switch("right", "a"))
    assert g.aufrufe == [("crossfader_side", (STRIPS["a"], B))]


def test_both_bits_at_once_say_nothing():
    g = s8_fake.Geraet()
    g.tasten()
    g.tasten(switch("left", "a"), switch("right", "a"))
    assert g.aufrufe == []


def test_the_channels_are_the_mixer_places():
    assert STRIPS == {"a": "deck/1", "b": "deck/2", "c": "pad/1", "d": "pad/2"}


def test_the_recording_of_the_device_sets_no_side():
    g = s8_fake.Geraet()
    for r in s8_fake.aufnahme():
        g.alt1 = g.b.s8_tasten(r, g.alt1)
    assert [c for c in g.aufrufe if c[0] == "crossfader_side"] == []


def test_the_side_goes_to_the_page_server_as_a_control_value(monkeypatch):
    calls = []
    monkeypatch.setattr(deck_seite, "_anfrage", lambda path, body=None, timeout=1.0: calls.append((path, body)) or {"ok": True})
    d = deck_seite.DeckSeite.__new__(deck_seite.DeckSeite)
    d.log = lambda *a: None
    d._aktion("xfader_side", "pad/1", B, None)
    assert calls == [("/regler", {"pfad": "pad/1/xseite", "nach": B, "ab": "jetzt"})]
