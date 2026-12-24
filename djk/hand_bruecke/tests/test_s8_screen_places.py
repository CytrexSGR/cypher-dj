# The pictures of the places that are no deck: a drum machine, a SEQ deck, a strudel or stems module with the envelope of its
# channel, and what SHIFT says there. Drawing only, with a fake of what the screen loop knows: no device, no network.
import numpy as np
import pytest
from PIL import Image

import s8_frame
import s8_places
import s8_view as s8_sicht
from s8_picture import assert_clean, spy_texts
from test_s8_screen_frame import LAGE, SEQ, Screen, bridge


def cell(nr):
    return {"id": f"c{nr}", "name": f"p{nr}", "farbe": nr, "laenge_beats": 4}


def unit(name, filled, muster=None):
    return {"spur_id": name, "name": name, "lauf": {"muster": muster, "ab_beat": 0, "wartend": None},
            "zellen": [cell(n) if n in filled else None for n in range(1, 17)]}


def machine(muster=3, wartend=None, units=("kick drum of the machine", "hat"), filled=(1, 2, 3, 4)):
    return {"typ": "rawline", "fill": 0, "spuren": [unit(u, filled, muster) for u in units],
            "lauf": {"muster": muster, "ab_beat": 0.0, "wartend": wartend, "durchlauf": 1, "aendert": False}}


def many(count, muted=(2,)):
    return {"gruppe_id": "g5", "folgen": [dict(SEQ["folgen"][0], spur_id=f"s{n}", name=f"pattern {n}", stumm=n in muted)
                                          for n in range(1, count + 1)]}


ENVELOPE = bytes((int(200 * abs(np.sin(i / 9.0))) for i in range(400)))


class Places(Screen):
    """The screen loop's knowledge with a machine on F, patterns on E and an envelope on every channel."""

    def __init__(self, machine_=None, seq=None, envelope=ENVELOPE, muted=False, transport=True, **k):
        super().__init__(**k)
        self.entry, self.seq, self.wave, self.muted, self.transport = machine_, seq, envelope, muted, transport

    def machine(self, nr):
        return self.entry if nr == 6 else None

    def seq_platz(self, nr):
        return self.seq if nr == 5 else None

    def group_muted(self, nr):
        return self.muted

    def envelope(self, channel):
        return self.wave

    def projekt_beat(self, bpm):
        return 1.0 if self.transport else None


def picture(monkeypatch, tmp_path, name, screen, place, **k):
    seen = spy_texts(monkeypatch)
    b = bridge(place=place, **k)
    b["places"] = s8_places.Places(lambda *a: None, anfrage=lambda *a, **k: {}, thread=False)
    img = s8_frame.frame(1, b, screen)
    assert img.shape == (272, 480, 3)
    assert_clean(seen, name)
    Image.fromarray(img).save(tmp_path / f"{name}.png")
    monkeypatch.undo()
    return img, [t for t, _ in seen], b


def zone(img):
    top, bottom = s8_frame.PICTURE
    return img[top:bottom, s8_frame.TAB_W:-s8_frame.TAB_W]


def lit(img, colour):
    return int((zone(img) == np.array(colour)).all(axis=2).sum())


# -- the drum machine ---------------------------------------------------------------------------------------------------

def test_a_machine_says_what_plays_and_what_the_pads_start(monkeypatch, tmp_path):
    _, words, _ = picture(monkeypatch, tmp_path, "machine", Places(machine(), beat=5.0), 6)
    assert "F RAWLINE" in words and "pattern 3 playing" in words and "next: -" in words and "pads 1-8" in words
    assert [w for w in words if w.startswith("PAT ")] == ["PAT 1", "PAT 2", "PAT 3", "PAT 4"], "an empty pattern has no word"
    assert "hat" in words and "bar position" in words


def test_a_machine_says_what_comes_next(monkeypatch, tmp_path):
    _, words, _ = picture(monkeypatch, tmp_path, "next", Places(machine(wartend={"muster": 4, "ab_beat": 8}), beat=5.0), 6)
    assert "next: pattern 4" in words
    _, words, _ = picture(monkeypatch, tmp_path, "stop", Places(machine(wartend={"muster": None, "ab_beat": 8}), beat=5.0), 6)
    assert "next: stop" in words
    _, words, _ = picture(monkeypatch, tmp_path, "stopped", Places(machine(muster=None), beat=5.0), 6)
    assert "stopped" in words


def test_more_units_than_rows_are_counted(monkeypatch, tmp_path):
    names = tuple(f"unit {n}" for n in range(1, 10))
    _, words, _ = picture(monkeypatch, tmp_path, "units", Places(machine(units=names), beat=1.0), 6)
    assert "unit 4" in words and "unit 5" not in words and "+5 units" in words


def test_the_bar_position_moves_with_the_clock(monkeypatch, tmp_path):
    early, _, _ = picture(monkeypatch, tmp_path, "early", Places(machine(), beat=0.5, envelope=None), 6)
    late, _, _ = picture(monkeypatch, tmp_path, "late", Places(machine(), beat=3.5, envelope=None), 6)
    assert lit(late, s8_sicht.PLACE_COLOUR["F"]) > lit(early, s8_sicht.PLACE_COLOUR["F"]) + 500


def test_fill_held_is_named(monkeypatch, tmp_path):
    seen = spy_texts(monkeypatch)
    b = bridge(place=6)
    b["sicht"][1].freeze = True
    Image.fromarray(s8_frame.frame(1, b, Places(machine(), beat=1.0))).save(tmp_path / "fill.png")
    assert_clean(seen, "fill")
    assert "FILL while held" in [t for t, _ in seen]


def test_a_machine_not_read_yet_says_so(monkeypatch, tmp_path):
    _, words, _ = picture(monkeypatch, tmp_path, "nodata", Places(None), 6)
    assert "F: no machine data" in words and not [w for w in words if w.startswith("PAT ")]


# -- the SEQ deck -------------------------------------------------------------------------------------------------------

def test_a_seq_deck_shows_one_row_per_pattern(monkeypatch, tmp_path):
    _, words, _ = picture(monkeypatch, tmp_path, "seq", Places(seq=many(3)), 5)
    assert "E SEQ 'acid line'" in words and "3 patterns" in words and "running" in words
    assert not [w for w in words if w.startswith(("page ", "pads "))], "one page: nothing to count"
    assert [w for w in words if w.startswith("SEQ ")] == ["SEQ 1", "SEQ 2", "SEQ 3"]
    assert [w for w in words if w.startswith("pattern ")] == ["pattern 1", "pattern 2", "pattern 3"]
    assert words.count("muted") == 1


@pytest.mark.parametrize("muted, transport, word", [(True, True, "muted"), (False, False, "stopped"), (True, False, "stopped")])
def test_a_seq_deck_says_whether_it_is_heard(monkeypatch, tmp_path, muted, transport, word):
    _, words, _ = picture(monkeypatch, tmp_path, f"seq-{word}", Places(seq=many(1, muted=()), muted=muted, transport=transport), 5)
    assert word in words and "running" not in words


def test_the_second_page_of_a_long_deck(monkeypatch, tmp_path):
    seen = spy_texts(monkeypatch)
    b = bridge(place=5)
    b["places"] = s8_places.Places(lambda *a: None, anfrage=lambda *a, **k: {}, thread=False)
    b["places"].turn(1, 1, 2)
    Image.fromarray(s8_frame.frame(1, b, Places(seq=many(10)))).save(tmp_path / "page2.png")
    words = [t for t, _ in seen]
    assert_clean(seen, "page2")
    assert "pads 9-10" in words and [w for w in words if w.startswith("SEQ ")] == ["SEQ 9", "SEQ 10"]


def test_eight_patterns_fit(monkeypatch, tmp_path):
    _, words, _ = picture(monkeypatch, tmp_path, "eight", Places(seq=many(8, muted=(1, 8))), 5)
    assert len([w for w in words if w.startswith("pattern ")]) == 8


@pytest.mark.parametrize("mute, word", [(False, "starting"), (True, "stopping")])
def test_a_seq_deck_that_waits_for_the_bar_says_so(monkeypatch, tmp_path, mute, word):
    seen = spy_texts(monkeypatch)
    b = bridge(place=5)
    b["places"] = s8_places.Places(lambda *a: None, anfrage=lambda *a, **k: {}, thread=False)
    b["places"].waiting[5, None] = {"mute": mute, "due": 1e12, "side": 1}
    Image.fromarray(s8_frame.frame(1, b, Places(seq=many(12)))).save(tmp_path / f"{word}.png")
    assert_clean(seen, word)
    assert word in [t for t, _ in seen]


@pytest.mark.parametrize("count, word", [(8, "LEVEL E off"), (3, "channel closed: turn LEVEL")])
def test_a_closed_seq_deck_says_so_whatever_its_length(monkeypatch, tmp_path, count, word):
    lage = dict(LAGE, regler={"place/5/fader": -200.0})
    _, words, _ = picture(monkeypatch, tmp_path, f"seq-closed-{count}", Places(seq=many(count)), 5, lage=lage)
    assert word in words


def test_the_long_words_of_a_machine_head_fit(monkeypatch, tmp_path):
    entry = machine(muster=16, wartend={"muster": 16, "ab_beat": 8}, filled=(16,))
    _, words, _ = picture(monkeypatch, tmp_path, "sixteen", Places(entry, beat=1.0), 6)
    assert "pattern 16 playing" in words and "next: pattern 16" in words


def test_the_name_a_new_seq_deck_gets_is_not_said_twice(monkeypatch, tmp_path):
    screen = Places(seq=many(2))
    screen.session = dict(screen.session, container=[dict(c, name="SEQ E") if c["buchstabe"] == "E" else c
                                                     for c in screen.session["container"]])
    _, words, _ = picture(monkeypatch, tmp_path, "seq-default-name", screen, 5)
    assert "E SEQ" in words


def test_a_seq_deck_without_patterns(monkeypatch, tmp_path):
    _, words, _ = picture(monkeypatch, tmp_path, "nopattern", Places(seq=None), 5)
    assert "no pattern" in words and not [w for w in words if w.startswith("SEQ ")]


# -- streams and envelopes ----------------------------------------------------------------------------------------------

@pytest.mark.parametrize("place, letter", [(7, "G"), (4, "D")])
def test_a_module_shows_the_envelope_of_its_channel(monkeypatch, tmp_path, place, letter):
    loud, words, _ = picture(monkeypatch, tmp_path, "stream", Places(), place)
    flat, _, _ = picture(monkeypatch, tmp_path, "stream-none", Places(envelope=None), place)
    colour = s8_sicht.PLACE_COLOUR[letter]
    assert lit(loud, colour) > lit(flat, colour) + 1000
    assert not [w for w in words if w.startswith(("PAT ", "SEQ ", "CUE "))]


def test_a_closed_channel_says_how_to_open_it(monkeypatch, tmp_path):
    lage = dict(LAGE, regler={"place/7/fader": -200.0})
    _, words, _ = picture(monkeypatch, tmp_path, "closed", Places(), 7, lage=lage)
    assert "channel closed: turn LEVEL" in words
    _, words, _ = picture(monkeypatch, tmp_path, "open", Places(), 7)
    assert "channel closed: turn LEVEL" not in words, "nothing heard from the core yet"


def test_a_fader_that_was_never_moved_is_closed(monkeypatch, tmp_path):
    """/lage names a strip row once the core has reported it; the fader of a module place starts closed (pult.json)."""
    spoken = dict(LAGE, regler={"keylock": 1})
    _, words, _ = picture(monkeypatch, tmp_path, "never-moved", Places(), 7, lage=spoken)
    assert "channel closed: turn LEVEL" in words
    _, words, _ = picture(monkeypatch, tmp_path, "opened", Places(), 7, lage=dict(LAGE, regler={"keylock": 1, "place/7/fader": -6.0}))
    assert "channel closed: turn LEVEL" not in words


# -- SHIFT --------------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("place, screen, word", [
    (6, Places(machine()), "SHIFT+PLAY = stop F"), (6, Places(machine(muster=None)), "SHIFT+PLAY = start F"),
    (5, Places(seq=many(2)), "SHIFT+PLAY = mute SEQ E"), (5, Places(seq=many(2), muted=True), "SHIFT+PLAY = start SEQ E"),
    (5, Places(seq=many(2), transport=False), "SHIFT+PLAY = start SEQ E")])
def test_shift_writes_out_what_play_does(monkeypatch, tmp_path, place, screen, word):
    _, words, _ = picture(monkeypatch, tmp_path, "shift", screen, place, shift=True)
    assert any(w.startswith(word) for w in words), words
