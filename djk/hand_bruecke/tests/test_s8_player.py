# The S8 loops view on the one loop player: each side shows one half (tracks 1..4 or 5..8), everything is addressed by `track`, and two sides on
# the same half do not fight (pick-up rule). Fake reports, no device, no network: posts go into a list.
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import loopdeck_page as loopdeck_seite  # noqa: E402
import s8_loopdeck as L  # noqa: E402
from test_s8_loopdeck import lauf, player, zelle  # noqa: E402
from test_s8_loopdeck_analog import Pult, druecke_taste, druecke_mit_shift, spur_posts  # noqa: E402

FADER = ("/loopdeck/spur", "fader_db")


@pytest.fixture
def pult():
    p = Pult()
    p.b.loopdeck.player = player()
    return p


def in_loops(p, *seiten):
    for s in seiten:
        p.b.stand["ansicht"][s] = "loops"


def befehle(p):
    p.b.loopdeck.leeren()
    aus = list(p.posts)
    p.posts.clear()
    return aus


def test_start_left_is_tracks_1_to_4_and_right_5_to_8(pult):
    links, rechts = pult.b.loops.values()
    assert (links.haelfte, rechts.haelfte) == (0, 1)
    seite, alle = pult.b.loopdeck, list(range(1, 2 * L.HALF + 1))
    assert [t["track"] for t in seite.deck(1)["spuren"] + seite.deck(2)["spuren"]] == alle
    assert seite.deck(1)["raster"] == "takt" and seite.deck(1)["gruppe_id"] == "g"


def test_pads_and_shift_pads_send_the_track_of_the_half(pult):
    in_loops(pult, 1, 2)
    pult.b.loopdeck.player["tracks"][5]["zellen"][0] = zelle()
    druecke_taste(pult.b, "right_pad_2")
    druecke_mit_shift(pult.b, "right", "right_pad_1")
    druecke_mit_shift(pult.b, "left", "left_pad_4")
    assert befehle(pult) == [("/loopdeck/start", {"track": 6, "zelle": 1}), ("/loopdeck/stopp", {"track": 5}),
                             ("/loopdeck/stopp", {"track": 4})]


def test_shift_and_the_deck_key_flips_the_half_of_that_side_only(pult):
    in_loops(pult, 1, 2)
    druecke_mit_shift(pult.b, "left", "left_deck")
    links, rechts = pult.b.loops.values()
    assert (links.haelfte, rechts.haelfte) == (1, 1)
    assert pult.b.stand["ansicht"] == {1: "loops", 2: "loops"}
    druecke_mit_shift(pult.b, "left", "left_deck")
    assert links.haelfte == 0
    druecke_taste(pult.b, "left_deck")   # without SHIFT the key leaves the view as before
    assert pult.b.stand["ansicht"][1] == "deck" and links.haelfte == 0


def test_shift_and_the_deck_key_outside_the_loops_view_opens_it_as_before(pult):
    druecke_mit_shift(pult.b, "left", "left_deck")
    links = next(iter(pult.b.loops.values()))
    assert pult.b.stand["ansicht"][1] == "loops" and links.haelfte == 0


def test_capture_loads_the_decks_loop_into_the_first_free_track_of_the_half(pult):
    in_loops(pult, 2)
    for z in range(8):
        pult.b.loopdeck.player["tracks"][4]["zellen"][z] = zelle()
    druecke_taste(pult.b, "right_capture")
    assert befehle(pult) == [("/loopdeck/laden", {"track": 6, "quelle": {"von_deck": 2}})]


def test_mute_grid_slice_and_knobs_send_the_track_and_never_a_deck(pult):
    in_loops(pult, 2)
    pult.b.loopdeck.player["tracks"][6]["zellen"][0] = dict(zelle(), beats=4)
    pult.b.loopdeck.player["tracks"][7]["eq"] = {"tief": 0.0, "mitte": 0.0, "hoch": 0.0}
    druecke_taste(pult.b, "right_on_3")
    druecke_taste(pult.b, "right_freeze")
    druecke_taste(pult.b, "right_on_3")
    druecke_taste(pult.b, "right_pad_2")
    pult.b.raster_drehen(2, 1)
    druecke_taste(pult.b, "right_fx_2")
    druecke_mit_shift(pult.b, "right", "right_on_1")   # slice mode: the on keys pick the focus, SHIFT or not
    druecke_taste(pult.b, "right_freeze")
    druecke_mit_shift(pult.b, "right", "right_on_1")
    pult.melde(right_fx_dial_4=64)
    posts = befehle(pult) + pult.tick()
    assert posts == [("/loopdeck/spur", {"track": 7, "mute": True}), ("/loopdeck/sprung", {"track": 7, "slice": 2}),
                     ("/loopdeck/raster", {"raster": "4takte"}), ("/loopdeck/spur", {"track": 5, "kill": {"tief": True}}),
                     ("/loopdeck/spur", {"track": 8, "eq": {"tief": 0.0}})]


def test_two_sides_on_the_same_half_a_move_on_one_does_not_make_the_other_jump(pult):
    b = pult.b
    in_loops(pult, 1, 2)
    list(b.loops.values())[-1].haelfte = 0   # both sides show tracks 1..4
    spur = b.loopdeck.player["tracks"][0]
    spur["fader_db"] = L.fader_db(127)
    pult.melde(left_fader_1=127, right_fader_1=127)       # both controls sit on the model: picked up
    pult.tick()
    pult.melde(left_fader_1=60, right_fader_1=127)
    assert pult.tick() == [("/loopdeck/spur", {"track": 1, "fader_db": pytest.approx(L.fader_db(60))})], "only the moved side posts"
    spur["fader_db"] = L.fader_db(60)                     # the poll brings the new model
    for _ in range(3):
        pult.melde(dt=0.3, left_fader_1=60, right_fader_1=127)
        assert pult.tick() == [], "the resting right fader must not push its old position"
    assert not b.abholung["right_fader_1"].abgeholt
    pult.melde(left_fader_1=60, right_fader_1=90)
    assert pult.tick() == [], "the right fader has not reached the model yet"
    pult.melde(left_fader_1=60, right_fader_1=40)         # crossed
    assert pult.tick() == [("/loopdeck/spur", {"track": 1, "fader_db": pytest.approx(L.fader_db(40))})]


def test_two_sides_on_the_same_half_share_the_pending_mute(pult):
    in_loops(pult, 1, 2)
    list(pult.b.loops.values())[-1].haelfte = 0
    druecke_taste(pult.b, "left_on_1")
    druecke_taste(pult.b, "right_on_1")
    assert befehle(pult) == [("/loopdeck/spur", {"track": 1, "mute": True}), ("/loopdeck/spur", {"track": 1, "mute": False})]


def test_after_a_half_flip_every_control_picks_up_again(pult):
    b = pult.b
    in_loops(pult, 1)
    b.loopdeck.player["tracks"][4]["fader_db"] = L.fader_db(30)
    pult.melde(left_fader_1=127)                          # picked up on track 1 (0 dB)
    pult.tick()
    druecke_mit_shift(b, "left", "left_deck")
    pult.melde(left_fader_1=127)
    assert pult.tick() == [], "track 5 is at another level: nothing until reached"
    pult.melde(left_fader_1=20)
    assert pult.tick() == [("/loopdeck/spur", {"track": 5, "fader_db": pytest.approx(L.fader_db(20))})]


def test_one_poll_reads_player_and_no_longer_the_two_halves():
    calls = []

    def anfrage(pfad, body=None):
        calls.append(pfad)
        return {"player": player(), "decks": {"1": {"spuren": []}, "2": None}, "beat": 0, "bpm": 120}

    s = loopdeck_seite.LoopdeckSeite(lambda *a: None, {1: "loops", 2: "deck"}, anfrage=anfrage, starte=False)
    assert s.holen() and calls == ["/loopdeck/stand"] and s.player["group_id"] == "g"
    assert [t["track"] for t in s.deck(2)["spuren"]] == [5, 6, 7, 8]
    s.anfrage = lambda p, body=None: {"player": None, "beat": None, "bpm": None}
    assert s.holen() and s.player is None and s.deck(1) is None


def test_the_launchpad_asks_for_the_poll_while_it_shows_the_player():
    s = loopdeck_seite.LoopdeckSeite(lambda *a: None, {1: "deck", 2: "deck"}, starte=False)
    assert not s.braucht_stand()
    s.launchpad = True
    assert s.braucht_stand()


def test_the_display_names_the_half_and_the_half_of_the_other_side():
    pytest.importorskip("PIL")
    from test_s8_loopdeck import stand_deck
    from test_s8_loopdeck_image import loops_image
    assert L.haelfte_text(0) == "1-4" and L.haelfte_text(1) == "5-8"
    assert L.kopf_text(1, None) == "LOOP 5-8"
    assert L.kopf_text(0, ("B", 1)) == "LOOP 1-4   B: 5-8"
    a = loops_image(stand_deck(), 1, 0.0, haelfte=0, andere=("B", 1))
    b = loops_image(stand_deck(), 1, 0.0, haelfte=1, andere=("B", 1))
    c = loops_image(stand_deck(), 1, 0.0, haelfte=0, andere=("B", 0))
    assert (a != b).any() and (a != c).any()
