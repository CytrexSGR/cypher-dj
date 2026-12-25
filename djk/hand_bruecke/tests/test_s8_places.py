# The eight keys around the screens show the places A..H; PLAY and the rest of the transport stay with the side's deck. Model first,
# then the bridge with fake reports: no device, no network, no core.
import pytest

import s8_fake
import s8_lights
import s8_places
import s8_view as s8_sicht

SESSION = {"container": [{"buchstabe": b, "typ": t, "name": n} for b, t, n in (
    ("A", "track", ""), ("B", "leer", ""), ("C", "track", ""), ("D", "strudel", "pad d"),
    ("E", "seq", "acid line"), ("F", "maschine", "rawline"), ("G", "stems", "vox"), ("H", "leer", ""), ("L", "loops", "loops"))]}
SIDES = ("left", "right")
KEYS = [(f"screen_left_{n}", n) for n in range(1, 5)] + [(f"screen_right_{n}", 4 + n) for n in range(1, 5)]


@pytest.mark.parametrize("key", ["screen_right_3", "screen_left_4", "screen_right_4", "screen_left_2"])
def test_shift_play_on_a_view_of_another_place_leaves_the_running_deck_alone(key):
    """Stems module G, strudel D, the empty H, the track of the other deck B: SHIFT + PLAY there must not stop the side's deck."""
    session = {"container": [dict(c, typ="track") if c["buchstabe"] == "B" else c for c in SESSION["container"]]}
    g = desk(session)
    g.druecke(f"left_{key}")
    g.midi.clear()
    g.tasten("left_shift")
    g.tasten("left_shift", "left_play")
    g.tasten()
    assert [m for m in g.midi if m[1] in (10, 62)] == [] and g.server.posts() == []
    g.druecke("left_play")
    assert [m[1] for m in g.midi if m[1] in (10, 62)] == [10, 10], "PLAY without SHIFT stays the deck's"


def desk(session=SESSION):
    g = s8_fake.Geraet()
    g.b.stand["session"] = session
    return g


def shown(g, d):
    return g.b.sicht[d].place


# -- the model ----------------------------------------------------------------------------------------------------------

def test_the_display_keys_name_the_eight_places():
    assert [s8_sicht.place_of_key(note) for note in range(40, 48)] == list(range(1, 9))
    assert s8_sicht.place_of_key(39) is None and s8_sicht.place_of_key(48) is None
    assert s8_sicht.LETTERS == "ABCDEFGH"


def test_a_side_starts_with_its_deck_and_home_returns_to_it():
    for d in (1, 2):
        side = s8_sicht.Side(d)
        assert (side.deck, side.place, side.scenes) == (d, d, False)
        side.show(7)
        assert (side.deck, side.place) == (d, 7)   # showing a module place never moves the transport of the side
        side.home()
        assert side.place == d


@pytest.mark.parametrize("place, mode", [(1, "deck"), (2, "empty"), (3, "deck"), (4, "stream"), (5, "seq"), (6, "machine"),
                                         (7, "stream"), (8, "empty")])
def test_the_place_decides_the_mode(place, mode):
    side = s8_sicht.Side(1)
    side.show(place, SESSION)
    assert s8_sicht.mode(side, SESSION, loops=False) == mode
    assert s8_sicht.mode(side, SESSION, loops=True) == "loops"


@pytest.mark.parametrize("session", [None, "no_project", {}, {"container": []}])
def test_without_a_stand_only_the_own_deck_is_known(session):
    side = s8_sicht.Side(2)
    assert s8_sicht.mode(side, session, loops=False) == "deck"
    side.show(5)
    assert s8_sicht.mode(side, session, loops=False) == "unknown"


# -- the keys -----------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("side, d", [("left", 1), ("right", 2)])
@pytest.mark.parametrize("key, place", KEYS)
def test_a_display_key_shows_its_place_and_calls_nothing(side, d, key, place):
    g = desk()
    g.druecke(f"{side}_{key}")
    assert shown(g, d) == place and shown(g, 3 - d) == 3 - d
    assert g.midi == [] and g.aufrufe == []
    assert g.b.stand["ansicht"][d] == "deck"


@pytest.mark.parametrize("key, place", KEYS)
def test_shift_with_a_display_key_sends_only_the_pre_listen_key_of_the_place(key, place):
    g = desk()
    g.druecke("left_shift", f"left_{key}")
    pfl = [m for m in g.midi if m[1] == 49]
    assert pfl == [bytes([0x90 | (place - 1), 49, 127]), bytes([0x80 | (place - 1), 49, 0])]
    assert [m for m in g.midi if m[0] & 0x0F != 12] == pfl   # beside the SHIFT key of the side itself nothing else
    assert shown(g, 1) == 1 and g.aufrufe == []


def test_the_rows_of_the_pre_listen_keys_are_in_the_map():
    rows = s8_fake.pult_rows()
    for place in range(1, len(s8_sicht.LETTERS) + 1):
        assert rows[("note", place, s8_sicht.NOTE_PFL)]["ziel"].endswith("/pfl")


def test_the_track_of_the_other_sides_deck_is_only_shown():
    side = s8_sicht.Side(2)
    side.show(3, SESSION)
    assert side.deck == side.nr and s8_sicht.mode(side, SESSION, loops=False) == "track"


@pytest.mark.parametrize("key", ["screen_left_2", "screen_left_4", "screen_right_1", "screen_right_2"])
def test_play_stays_with_the_deck_of_the_side_whatever_place_is_shown(key):
    g = desk()
    g.druecke(f"left_{key}")
    g.druecke("left_play")
    assert g.midi == [bytes([0x9C, 10, 127]), bytes([0x8C, 10, 0])]


@pytest.mark.parametrize("button", ["hotcue", "back"])
def test_hotcue_and_back_return_to_the_deck(button):
    g = desk()
    g.druecke("right_screen_right_2")
    g.druecke(f"right_{button}")
    assert shown(g, 2) == 2 and g.midi == []
    g.druecke("right_deck")
    g.druecke(f"right_{button}")
    assert g.b.stand["ansicht"][2] == "deck" and shown(g, 2) == 2 and g.midi == []


def test_deck_toggles_the_loop_player_and_returns_to_the_shown_place():
    g = desk()
    g.druecke("left_screen_right_1")
    g.druecke("left_deck")
    assert g.b.stand["ansicht"][1] == "loops"
    g.druecke("left_deck")
    assert g.b.stand["ansicht"][1] == "deck" and shown(g, 1) == 5


def test_a_display_key_leaves_the_loop_player():
    g = desk()
    g.druecke("left_deck")
    g.druecke("left_screen_left_2")
    assert g.b.stand["ansicht"][1] == "deck" and shown(g, 1) == 2


# -- pads and browse ------------------------------------------------------------------------------------------------------

def hotcues(g):
    return [c for c in g.aufrufe if c[0] == "hotcue"]


def test_pads_set_hot_cues_on_the_own_deck_only():
    g = desk()
    g.druecke("left_pad_3")
    assert hotcues(g) == [("hotcue", (1, 3))]


@pytest.mark.parametrize("key", ["screen_left_2", "screen_left_4", "screen_right_1", "screen_right_2", "screen_right_3",
                                 "screen_right_4"])
def test_pads_are_dead_in_a_place_view(key):
    g = desk()
    g.druecke(f"left_{key}")
    for n in range(1, 9):
        g.druecke(f"left_pad_{n}")
        g.druecke("left_shift", f"left_pad_{n}")
    assert hotcues(g) == []
    assert [m for m in g.midi if 20 <= m[1] <= 27] == []


def test_the_browse_encoder_never_moves_a_track_and_opens_no_library_on_a_place_that_holds_something():
    g = desk()
    g.tasten(nibble={1: 0x00})
    g.tasten(nibble={1: 0x10})
    assert g.aufrufe == [] and g.b.library.is_open(1)
    g.druecke("left_screen_right_1")   # the SEQ deck on E
    g.tasten(nibble={1: 0x30})
    assert g.aufrufe == [] and not g.b.library.is_open(1)


def test_the_loop_encoder_keeps_the_loop_size_of_the_deck_in_a_place_view():
    g = desk()
    g.druecke("left_screen_right_2")
    g.tasten(nibble={1: 0x00})
    g.tasten(nibble={1: 0x01})
    assert [c for c in g.aufrufe if c[0] == "loop_groesse"] == [("loop_groesse", (1, 8))]


# -- lights -----------------------------------------------------------------------------------------------------------

def pad_frames(g):
    """The 24 pad bytes per LED report that the LED thread of the bridge sends for the state of now."""
    frames = {}

    class Usb:
        def senden(self, frame):
            frames[frame[0]] = bytes(frame[1:25])
            if len(frames) == 2:
                end.set()

    end = __import__("threading").Event()
    g.b.stop = __import__("threading").Event()
    s8_lights.run(g.b, Usb(), end, hz=1000.0)
    return frames


def test_pads_are_dark_in_a_place_view():
    g = desk()
    g.b.stand["cues"] = {1: {1: 0.0}}
    assert any(pad_frames(g)[0x80])
    g.druecke("left_screen_right_1")
    assert not any(pad_frames(g)[0x80])


@pytest.mark.parametrize("unit, shown", [
    ({"name": "M1.3", "klang": "takt-stimme"}, "T3"),
    ({"name": "M1.3", "klang": "tk-big-kick-1a2b3c4d", "sample": "Big Kick"}, "Big Kick"),
    ({"name": "M1.3", "klang": "tk-big-kick-1a2b3c4d"}, "T3"),
    ({"name": "my snare", "klang": "tk-big-kick-1a2b3c4d", "sample": "Big Kick"}, "my snare")])
def test_a_drum_track_is_called_by_its_sample(unit, shown):
    assert s8_places.unit_name("takt16", 3, unit) == shown


def test_a_track_with_a_graph_is_called_by_the_title_the_server_gives():
    assert s8_places.unit_name("frei", 2, {"name": "M1.2", "klang": "dub-siren", "klang_titel": "Dub Siren"}) == "Dub Siren"
    assert s8_places.unit_name("frei", 2, {"name": "M1.2", "klang": "my-own-graph"}) == "my-own-graph"


def test_a_disconnect_forgets_the_held_layers():
    g = desk()
    g.tasten()
    g.tasten("left_remix")
    assert g.b.sicht[1].scenes is True
    g.b.release_all()
    assert g.b.sicht[1].scenes is False
