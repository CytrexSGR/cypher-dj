# REMIX held turns the pads into the eight scenes of the loop player, on every view; letting go gives the pads back. Fake reports.
import pytest

import s8_fake
from test_s8_places import desk, pad_frames


class Player:
    """Stands in for the loop player requests: what was sent, and no stand."""

    def __init__(self):
        self.posts = []

    def senden(self, route, body):
        self.posts.append((route, body))

    def deck(self, side):
        return None

    def beat_jetzt(self):
        return None


def scene_desk(session=None):
    g = desk(session) if session else desk()
    g.b.loopdeck = Player()
    return g


def hold(g, *pads, side="left", shift=False):
    """REMIX down, each pad pressed and let go, REMIX up."""
    held = [f"{side}_remix"] + ([f"{side}_shift"] if shift else [])
    g.tasten()
    g.tasten(*held)
    for p in pads:
        g.tasten(*held, f"{side}_pad_{p}")
        g.tasten(*held)
    g.tasten()


@pytest.mark.parametrize("view", ["deck", "place", "loops"])
def test_a_pad_launches_the_scene_of_its_number(view):
    g = scene_desk()
    if view == "place":
        g.druecke("left_screen_right_1")
    if view == "loops":
        g.druecke("left_deck")
    hold(g, 1, 3, 8)
    assert g.b.loopdeck.posts == [("/loopdeck/szene", {"zeile": n}) for n in (1, 3, 8)]
    assert [c for c in g.aufrufe if c[0] == "hotcue"] == []
    assert g.midi == []


def test_with_shift_only_the_half_of_the_side_is_launched():
    g = scene_desk()
    hold(g, 6, side="left", shift=True)
    hold(g, 2, side="right", shift=True)
    assert [b for _, b in g.b.loopdeck.posts] == [{"zeile": 6, "haelfte": 1}, {"zeile": 2, "haelfte": 2}]


def test_after_letting_go_the_pads_are_the_deck_again():
    g = scene_desk()
    hold(g, 1)
    g.druecke("left_pad_2")
    assert [c for c in g.aufrufe if c[0] == "hotcue"] == [("hotcue", (1, 2))]
    assert len(g.b.loopdeck.posts) == 1


def test_remix_held_on_one_side_leaves_the_other_alone():
    g = scene_desk()
    g.b.stand["session"] = None   # no stand: the right side's own deck B takes hot cues
    g.tasten()
    g.tasten("left_remix")
    g.tasten("left_remix", "right_pad_1")
    assert g.b.loopdeck.posts == [] and [c for c in g.aufrufe if c[0] == "hotcue"] == [("hotcue", (2, 1))]


def test_the_pads_show_the_scene_colours_while_held():
    scenes = [{"farbe": n, "name": f"s{n}"} for n in range(8)]
    session = {"container": [{"buchstabe": "L", "typ": "loops", "spalten": []}], "szenen": scenes}
    g = scene_desk(session)
    g.tasten()
    g.tasten("left_remix")
    frame = pad_frames(g)[0x80]
    colours = {bytes(frame[i * 3:i * 3 + 3]) for i in range(8)}
    assert len(colours) == 8 and all(any(c) for c in colours)


def test_the_right_screen_keys_are_no_scene_keys_any_more():
    g = scene_desk()
    g.druecke("left_deck")
    g.druecke("left_screen_right_1")
    assert g.b.loopdeck.posts == []
    assert s8_fake.pult_rows()   # the map still loads


def test_with_shift_the_pad_lights_answer_for_the_half_of_the_side_only():
    full = {"zellen": [{"farbe": 1}] + [None] * 7}
    empty = {"zellen": [None] * 8}
    session = {"container": [{"buchstabe": "L", "typ": "loops", "spalten": [empty] * 4 + [full] * 4}],
               "szenen": [{"farbe": 2, "name": ""}] * 8}
    g = scene_desk(session)
    g.tasten()
    g.tasten("left_remix")
    bright = pad_frames(g)[0x80][:3]
    g.tasten("left_remix", "left_shift")
    assert pad_frames(g)[0x80][:3] != bright, "tracks 1 to 4 have no clip in row 1: that pad stops them"
