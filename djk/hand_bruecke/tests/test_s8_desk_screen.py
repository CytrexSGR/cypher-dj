# The S8 screen of a side that works on a drum machine or a SEQ deck because its deck holds no track: what it says about PLAY, the
# four strips over the faders, and that no line of the empty deck is left. Drawing only: no device, no network.
import pytest
from PIL import Image

import s8_desk
import s8_frame
import s8_places
from s8_picture import assert_clean, spy_texts
from test_s8_desk import deck_of_patterns, lage, machine
from test_s8_screen_frame import SESSION, Screen, bridge

PLACES = {"A": "maschine", "B": "maschine", "C": "track", "D": "strudel", "E": "seq", "F": "maschine", "G": "stems", "H": "leer"}
DESK_SESSION = dict(SESSION, container=[dict(c, typ=PLACES.get(c["buchstabe"], c["typ"])) for c in SESSION["container"]])


class Desk(Screen):
    """The screen loop's knowledge with machines on A and F and patterns on E."""

    def __init__(self, machines=None, seq=None, levels=None, muted=False, transport=True, **k):
        super().__init__(session=DESK_SESSION, **k)
        self.machines = {1: machine()} if machines is None else machines
        self.seq, self.levels_, self.muted, self.transport = seq, levels or {}, muted, transport

    def machine(self, nr):
        return self.machines.get(nr)

    def seq_platz(self, nr):
        return self.seq if nr == 5 else None

    def track_faders(self):
        return self.levels_

    def group_muted(self, nr):
        return self.muted

    def projekt_beat(self, bpm):
        return 1.0 if self.transport else None

    def read_at(self, what):
        return float("inf")   # read just now


def picture(monkeypatch, tmp_path, name, screen, place=1, decks=None, shift=False, hand=(), page=0, boxes=None):
    seen = spy_texts(monkeypatch)
    b = bridge(place=place, lage=decks or lage(), shift=shift)
    b["session"] = DESK_SESSION
    b["places"] = s8_places.Places(lambda *a: None, anfrage=lambda *a, **k: {}, thread=False)
    b["desk"] = s8_desk.Desk(b, lambda *a: None, anfrage=lambda *a, **k: {}, thread=False)
    for n, v7 in enumerate(hand, 1):
        b["keys"].position[1, n] = v7
    if page:
        b["desk"].paged[1] = (place, page)
    img = s8_frame.frame(1, b, screen)
    assert img.shape == (272, 480, 3)
    assert_clean(seen, name)
    Image.fromarray(img).save(tmp_path / f"{name}.png")
    monkeypatch.undo()
    if boxes is not None:
        boxes.update(seen)
    return [t for t, _ in seen]


FLUX_HALF = 18   # the mark of slip is this far to both sides of its word


@pytest.mark.parametrize("place, row, said, loaded", [(1, "deck/1/fader", "mixer fader A off", ()),
                                                      (6, "place/6/fader", "LEVEL F off", ()),
                                                      (1, "deck/1/fader", "fader off", (1,))])
def test_the_flux_mark_stands_apart_from_the_words_beside_it(monkeypatch, tmp_path, place, row, said, loaded):
    screen = Desk({1: machine(), 6: machine()}, slip={1})
    closed = dict(lage(*loaded), regler={row: -200.0, "keylock": 1.0})
    boxes = {}
    picture(monkeypatch, tmp_path, "flux", screen, place=place, decks=closed, boxes=boxes)
    centre = (boxes["FLUX"][0] + boxes["FLUX"][2]) / 2
    assert boxes[said][0] - (centre + FLUX_HALF) >= 4, boxes


def test_a_seq_deck_without_a_note_says_so_instead_of_offering_a_start(monkeypatch, tmp_path):
    screen = Desk(seq=deck_of_patterns(2), transport=False)
    screen.silent_tracks = lambda: {"s1", "s2"}
    words = picture(monkeypatch, tmp_path, "noteless", screen, place=5)
    assert "PLAY = E" in words and words.count("no notes") == 3, "the PLAY line and the two ON keys"
    words = picture(monkeypatch, tmp_path, "noteless-shift", screen, place=5, shift=True)
    assert not [w for w in words if "SHIFT+PLAY" in w], words


def of_the_empty_deck(words):
    return [w for w in words if "(empty)" in w or w in ("vol", "A no stems") or w.startswith(("MUTE drums", "A DRUMS", "loop "))]


@pytest.mark.parametrize("entry, state", [(machine(), "stopped"), (machine(muster=1), "running"),
                                          (machine(wartend={"muster": 1, "ab_beat": 8}), "starts on 1"),
                                          (machine(muster=1, wartend={"muster": None, "ab_beat": 8}), "stops on 1"),
                                          (machine(filled=()), "no pattern")])
def test_the_line_says_what_play_does_and_no_line_of_the_empty_deck_is_left(monkeypatch, tmp_path, entry, state):
    words = picture(monkeypatch, tmp_path, "machine", Desk({1: entry}, beat=1.0))
    assert "PLAY = A" in words and "RAWLINE" in words and state in words
    assert not of_the_empty_deck(words), words


def test_the_strips_name_the_units_their_level_and_their_mute(monkeypatch, tmp_path):
    words = picture(monkeypatch, tmp_path, "strips", Desk({1: machine(units=("kick", "hat"), db=-6.0, muted=(2,))}))
    assert [w for w in words if w.startswith("MUTE")] == ["MUTE kick", "MUTE hat"]
    assert words.count("-6 dB") == 2


def test_more_than_four_units_are_pages_of_the_loop_knob(monkeypatch, tmp_path):
    names = tuple(f"unit {n}" for n in range(1, 17))
    words = picture(monkeypatch, tmp_path, "page", Desk({1: machine(units=names)}), page=1)
    assert [w for w in words if w.startswith("MUTE")] == [f"MUTE unit {n}" for n in range(5, 9)]
    assert "faders 5-8 of 16 · LOOP knob" in words


@pytest.mark.parametrize("place, row, said", [(1, "deck/1/fader", "mixer fader A off"), (6, "place/6/fader", "LEVEL F off")])
def test_a_closed_channel_names_the_control_that_closed_it(monkeypatch, tmp_path, place, row, said):
    screen = Desk({1: machine(muster=1), 6: machine(muster=1)})
    closed = dict(lage(), regler={row: -200.0, "keylock": 1.0})
    words = picture(monkeypatch, tmp_path, "closed", screen, place=place, decks=closed)
    assert said in words
    assert "running, unheard" in words and "running" not in words, "it runs and nothing of it sounds"
    opened = dict(lage(), regler={row: 0.0})
    words = picture(monkeypatch, tmp_path, "open", screen, place=place, decks=opened)
    assert said not in words and "running" in words


@pytest.mark.parametrize("typ, unit, name", [("rawline", {"name": "A.1"}, "RAWLINE"), ("lowline", {"name": "M1.1"}, "LOWLINE"),
                                             ("rb338", {"name": "A.1", "klang": None}, "303 1"),
                                             ("frei", {"name": "F.1", "klang": "drums-808"}, "drums-808"),
                                             ("takt16", {"name": "D.1", "klang": "takt-stimme"}, "T1"),
                                             ("rb338", {"name": "my acid"}, "my acid")])
def test_a_unit_is_called_after_its_instrument(monkeypatch, tmp_path, typ, unit, name):
    entry = dict(machine(), typ=typ)
    entry["spuren"][0].update(unit)
    words = picture(monkeypatch, tmp_path, "names", Desk({1: entry}))
    assert f"MUTE {name}" in words
    assert unit["name"] == name or unit["name"] not in words, "neither in the strip nor in the unit rows of the picture"


def test_a_unit_without_a_note_offers_no_mute(monkeypatch, tmp_path):
    entry = machine(units=("kick", "hat"))
    entry["spuren"][1]["zellen"] = [None] * 16
    words = picture(monkeypatch, tmp_path, "no-notes", Desk({1: entry}))
    assert "MUTE kick" in words and "MUTE hat" not in words and "no notes" in words


def test_a_hand_that_has_not_met_the_level_is_told_which_way_to_go(monkeypatch, tmp_path):
    screen = Desk({1: machine(units=("kick", "hat"), db=-6.0)})
    words = picture(monkeypatch, tmp_path, "apart", screen, hand=(0, 127))
    assert "▲ -6 dB" in words and "▼ -6 dB" in words and "move fader ▲▼ to take over" in words
    words = picture(monkeypatch, tmp_path, "met", screen, hand=(64, 64))
    assert not [w for w in words if "▲" in w or "▼" in w], words


def test_pages_and_the_hint_share_the_head_line(monkeypatch, tmp_path):
    names = tuple(f"unit {n}" for n in range(1, 17))
    closed = dict(lage(), regler={"deck/1/fader": -200.0})
    words = picture(monkeypatch, tmp_path, "both", Desk({1: machine(units=names)}), page=3, hand=(0, 0, 0, 0), decks=closed)
    assert "13-16/16 LOOP · ▲▼ move fader" in words and "mixer fader A off" in words


def test_pads_and_faders_are_not_both_counted_in_pages(monkeypatch, tmp_path):
    names = tuple(f"unit {n}" for n in range(1, 17))
    words = picture(monkeypatch, tmp_path, "counts", Desk({1: machine(units=names, muster=1)}), page=3)
    assert "pads 1-8" in words and "faders 13-16 of 16 · LOOP knob" in words
    assert not [w for w in words if w.startswith("page ")]


@pytest.mark.parametrize("typ, code", [("rawline", "BASS"), ("lowline", "BASS"), ("takt16", "DRM"), ("rb338", "303"),
                                       ("frei", "BOX")])
def test_the_tab_of_a_machine_says_which_machine(monkeypatch, tmp_path, typ, code):
    words = picture(monkeypatch, tmp_path, "tab", Desk({1: dict(machine(), typ=typ)}))
    assert words[words.index("A") + 1] == code


def test_flux_that_is_on_shows_on_the_desk_too(monkeypatch, tmp_path):
    assert "FLUX" in picture(monkeypatch, tmp_path, "flux", Desk(slip={1}))
    assert "FLUX" not in picture(monkeypatch, tmp_path, "no-flux", Desk())


@pytest.mark.parametrize("count, hand, said", [(16, (0, 0, 0, 0), "▲▼ move fader"), (16, (), "faders 13-16/16"),
                                               (4, (0, 0, 0, 0), "▲▼ move fader")])
def test_beside_the_flux_mark_the_head_line_is_short_instead_of_cut(monkeypatch, tmp_path, count, hand, said):
    names = tuple(f"unit {n}" for n in range(1, count + 1))
    closed = dict(lage(), regler={"deck/1/fader": -200.0})
    words = picture(monkeypatch, tmp_path, "narrow", Desk({1: machine(units=names)}, slip={1}), page=count // 4 - 1,
                    hand=hand, decks=closed)
    assert said in words and "FLUX" in words and "mixer fader A off" in words


@pytest.mark.parametrize("place, screen", [(1, Desk({1: machine(filled=())})), (5, Desk(seq=deck_of_patterns(0)))])
def test_shift_offers_no_play_where_there_is_nothing_to_start(monkeypatch, tmp_path, place, screen):
    words = picture(monkeypatch, tmp_path, "nothing", screen, place=place, shift=True)
    assert "no pattern" in words and not [w for w in words if "SHIFT+PLAY" in w], words


def test_with_a_track_and_a_machine_shown_play_names_the_track(monkeypatch, tmp_path):
    deck = lage(playing=(1,))
    deck["decks"][0]["titel"] = "Night drive"
    words = picture(monkeypatch, tmp_path, "both", Desk({1: machine()}), decks=deck)
    assert "PLAY = A track" in words and "Night drive" in words and "stopped" in words


def test_shift_says_what_shift_play_does(monkeypatch, tmp_path):
    words = picture(monkeypatch, tmp_path, "shift", Desk({1: machine(muster=1)}), shift=True)
    assert any(w.startswith("SHIFT+PLAY = stop A") for w in words) and "PLAY = A" in words


def test_shift_says_that_a_press_takes_a_waiting_stop_back(monkeypatch, tmp_path):
    waiting = machine(muster=1, wartend={"muster": None, "ab_beat": 8})
    words = picture(monkeypatch, tmp_path, "shift-back", Desk({1: waiting}), shift=True)
    assert any(w.startswith("SHIFT+PLAY = take the stop back") for w in words), words


@pytest.mark.parametrize("muted, transport, state",[(False, True, "running"), (True, True, "stopped"), (False, False, "stopped")])
def test_a_seq_deck_on_the_side(monkeypatch, tmp_path, muted, transport, state):
    screen = Desk(seq=deck_of_patterns(3, muted=(3,)), levels={"s1": 0.0, "s2": -12.0, "s3": -200.0}, muted=muted,
                  transport=transport)
    words = picture(monkeypatch, tmp_path, "seq", screen, place=5)
    assert "PLAY = E" in words and "SEQ acid line" in words and state in words
    assert [w for w in words if w.startswith("MUTE")] == ["MUTE line 1", "MUTE line 2", "MUTE line 3"]
    assert "-12 dB" in words and "off" in words
    assert not of_the_empty_deck(words), words


def test_a_machine_not_read_yet_has_no_strips(monkeypatch, tmp_path):
    words = picture(monkeypatch, tmp_path, "unread", Desk({}))
    assert "PLAY = A" in words and not [w for w in words if w.startswith("MUTE")]
    assert "no data" in words and "no pattern" not in words, "nothing is claimed about a machine not read yet"


def test_with_a_track_the_screen_is_the_decks(monkeypatch, tmp_path):
    deck = lage(playing=(1,))
    deck["decks"][0]["titel"] = "Night drive"
    words = picture(monkeypatch, tmp_path, "track", Desk({6: machine(muster=1)}), place=6, decks=deck)
    assert "PLAY = A track" in words and "Night drive" in words and "MUTE drums" in words and "MUTE kick" not in words


@pytest.mark.parametrize("place", [4, 8])
def test_an_empty_deck_has_no_stem_columns(monkeypatch, tmp_path, place):
    words = picture(monkeypatch, tmp_path, f"empty-{place}", Desk(), place=place)
    assert words.count("A empty") == 4 and not [w for w in words if w.startswith("MUTE")]
    Image.open(tmp_path / f"empty-{place}.png").verify()
