# What the S8 screens say is so: the level of each stem next to the fader that stands under it, the tracks of the half in the loop
# player, the time left of every running deck, a closed channel, the pre-listen mark, the waiting start, the recording that landed.
# No device, no network.
import time

import pytest

np = pytest.importorskip("numpy")
pytest.importorskip("PIL")

import s8_frame  # noqa: E402
from s8_picture import assert_clean, spy_texts  # noqa: E402
from test_s8_screen_frame import LAGE, Screen, bridge, cell_pads, starts  # noqa: E402

COL_W = 100


def regler(**rows):
    return dict(LAGE, regler=dict(LAGE["regler"], **{k.replace("__", "/"): v for k, v in rows.items()}))


def drawn(monkeypatch, b, screen=None, side=1):
    """(picture, words, {word: box}) of one frame."""
    seen = spy_texts(monkeypatch)
    img = s8_frame.frame(side, b, screen or Screen())
    assert_clean(seen, "readings")
    monkeypatch.undo()
    return img, [t for t, _ in seen], dict(seen)


# -- the stems ----------------------------------------------------------------------------------------------------------

def column(n):
    return s8_frame.TAB_W + n * COL_W


def mark_x(n, v7):
    return column(n) + 6 + int((COL_W - 13) * v7 / 127.0)


def bar_pixels(img, n, at):
    """How many pixels of the level bar of column n (0..3) are filled, the three of the fader mark at `at` left out."""
    row = img[s8_frame.COL_Y + 12]
    return sum((row[x] == s8_frame.GRAU).all() or (row[x] == s8_frame.ROT).all() for x in range(column(n) + 7, column(n) + COL_W - 7)
               if not mark_x(n, at) <= x <= mark_x(n, at) + 2)


def tick(img, n, v7):
    """The colour of the fader mark of column n at the 7-bit position `v7`."""
    return tuple(int(c) for c in img[s8_frame.COL_Y + 10, mark_x(n, v7) + 1])


def with_faders(*v7):
    b = bridge()
    for n, v in enumerate(v7, 1):
        b["keys"].position[1, n] = v
    return b


def test_the_stem_bar_is_the_level_the_core_holds_not_the_fader(monkeypatch):
    """Measured: after A, C, A the bar read full while the core held the drums at -200 dB, and empty on a freshly loaded C."""
    b = with_faders(127, 0, 64, 127)
    silent_drums = {(1, 1): -200.0}   # the fader is up; every other row stands at its default of 0 dB
    img, _, _ = drawn(monkeypatch, b, Screen(values=silent_drums))
    assert bar_pixels(img, 0, 127) == 0 and tick(img, 0, 127) == s8_frame.GELB
    assert bar_pixels(img, 1, 0) > 70 and tick(img, 1, 0) == s8_frame.GELB, "full stem, fader at the bottom"
    assert bar_pixels(img, 3, 127) > 70 and tick(img, 3, 127) == s8_frame.GRAU, "fader and stem agree: a plain mark"
    edge = [tuple(int(c) for c in img[s8_frame.COL_Y + 14, column(n) + 50]) == s8_frame.GELB for n in range(4)]
    assert edge == [True, True, True, False], "the columns apart are marked, a full bar too"


def test_a_muted_stem_has_an_empty_bar_and_a_red_mark_where_it_comes_back(monkeypatch):
    b = with_faders(100, 100, 100, 100)
    b["keys"].set_mute(1, 2, True)
    values = {(1, 2): -200.0}
    values.update({(1, n): 40.0 * np.log10(100 / 127.0) for n in (1, 3, 4)})
    img, words, _ = drawn(monkeypatch, b, Screen(values=values))
    assert bar_pixels(img, 1, 100) == 0 and tick(img, 1, 100) == s8_frame.ROT and "MUTE bass" in words
    assert tick(img, 0, 100) == s8_frame.GRAU


class Blind(Screen):
    """Before the first picture of the event stream."""

    def stem_values(self):
        return None


def test_without_a_picture_of_the_core_no_level_is_claimed(monkeypatch):
    img, _, _ = drawn(monkeypatch, with_faders(127, 127, 127, 127), Blind())
    assert bar_pixels(img, 0, 127) == 0 and tick(img, 0, 127) == s8_frame.GRAU


def test_the_columns_name_their_deck(monkeypatch):
    """Under another place (the screen shows B) MUTE drums still mutes A: the column says so."""
    _, words, _ = drawn(monkeypatch, bridge(place=2), Screen())
    assert [w for w in words if w.endswith(("DRUMS", "BASS", "OTHER", "VOCALS"))] == ["A DRUMS", "A BASS", "A OTHER", "A VOCALS"]
    _, words, _ = drawn(monkeypatch, bridge(place=3), Screen())
    assert "C DRUMS" in words


# -- the loop player ------------------------------------------------------------------------------------------------------

def test_the_loop_player_names_the_tracks_of_its_half(monkeypatch):
    """The right side starts on tracks 5 to 8: the words under the screen and on the pads name them."""
    b = bridge(side=2, loops=True)
    _, words, _ = drawn(monkeypatch, b, side=2)
    assert starts(words, "TRK ") == ["TRK 5", "TRK 6", "TRK 7", "TRK 8"]
    assert starts(words, "MUTE ") == ["MUTE 5", "MUTE 6", "MUTE 7", "MUTE 8"]
    assert cell_pads(words) == [f"T{t} CELL {c}" for c in (1, 2) for t in (5, 6, 7, 8)]
    b["loops_sicht"][2].paar = 2
    _, words, _ = drawn(monkeypatch, b, side=2)
    assert cell_pads(words) == [f"T{t} CELL {c}" for c in (5, 6) for t in (5, 6, 7, 8)]


@pytest.mark.parametrize("layer, word", [("filter", "FLT 0"), ("hall", "NO HALL"), ("delay", "NO DLY"), ("tief", "KILL")])
def test_under_shift_the_loop_player_keys_and_pads_name_their_track(monkeypatch, layer, word):
    b = bridge(side=2, loops=True, shift=True)
    b["loops_sicht"][2].schicht = layer
    _, words, _ = drawn(monkeypatch, b, side=2)
    assert [w for w in words if w.startswith(word + " ")] == [f"{word} {t}" for t in (5, 6, 7, 8)]
    assert starts(words, "STOP ") == [f"STOP T{t}" for t in (5, 6, 7, 8)] * 2, "both pads of a column stop its track"


def test_in_slice_mode_the_keys_name_the_focus_tracks(monkeypatch):
    b = bridge(side=2, loops=True)
    b["loops_sicht"][2].slice = True
    _, words, _ = drawn(monkeypatch, b, side=2)
    assert starts(words, "FOCUS ") == ["FOCUS 5", "FOCUS 6", "FOCUS 7", "FOCUS 8"]


# -- the other running decks ------------------------------------------------------------------------------------------------

def test_every_running_deck_keeps_its_time_left_on_its_tab(monkeypatch):
    """The left side chose C: A keeps running and its time left stays in sight."""
    _, words, boxes = drawn(monkeypatch, bridge(place=3), Screen())
    assert words.count("-3:03") == 4, "tabs A, B, C and the deck line (D holds a module)"
    _, words, _ = drawn(monkeypatch, bridge(), Screen(status=1))
    assert words.count("-3:03") == 1 and words.count("TRK") == 3, "a standing deck: its kind, the time only in the deck line"
    _, words, _ = drawn(monkeypatch, bridge(shift=True), Screen())
    assert words.count("PFL") == 8


def test_time_left_and_a_closed_channel_are_set_large(monkeypatch):
    _, _, boxes = drawn(monkeypatch, bridge(lage=regler(deck__1__fader=-200.0)), Screen(status=1))
    for word in ("-3:03", "fader off"):
        x0, y0, x1, y1 = boxes[word]
        assert y1 - y0 >= 14, f"{word!r} is only {y1 - y0} px high"


@pytest.mark.parametrize("a, b", [(10.0, 30.1), (10.5, 30.0)])
def test_the_large_fader_off_leaves_room_for_the_rest_of_the_head_line(monkeypatch, a, b):
    from test_s8_screen_frame import SECTION, Phased, lage_with
    lage = lage_with(abschnitt=dict(SECTION, danach="break", bis_wechsel_takte=16), loop={"start": 0, "laenge": 64})
    lage["regler"] = dict(lage["regler"], **{"deck/1/fader": -200.0})
    _, words, _ = drawn(monkeypatch, bridge(lage=lage), Phased(a, b, slip={1}))
    assert {"next: BREAK in 16 bars", "LOOP 64", "FLUX", "fader off"} <= set(words)


def test_a_fader_the_core_never_heard_of_is_a_closed_channel(monkeypatch):
    rows = {k: v for k, v in LAGE["regler"].items() if k != "deck/1/fader"}
    _, words, _ = drawn(monkeypatch, bridge(lage=dict(LAGE, regler=dict(rows, keylock=1.0))))
    assert "fader off" in words
    _, words, _ = drawn(monkeypatch, bridge(lage=dict(LAGE, regler=rows)))
    assert "fader off" not in words, "the core has not spoken yet: nothing is claimed"


# -- marks ----------------------------------------------------------------------------------------------------------------

def test_the_pre_listen_mark_shows_on_the_tab_that_is_shown(monkeypatch):
    img, _, _ = drawn(monkeypatch, bridge(lage=regler(deck__1__pfl=1.0)))
    assert tuple(img[1, 1]) == s8_frame.GELB and tuple(img[4, 4]) == s8_frame.HG, "a dark frame between the yellow and the colour"
    img, _, _ = drawn(monkeypatch, bridge())
    assert tuple(img[4, 4]) == s8_frame.PLACE_COLOUR["A"]


def test_a_start_that_waits_for_the_one_says_so(monkeypatch):
    b = bridge(sync=True)
    b["keys"].waiting[1] = time.monotonic() + 10
    _, words, _ = drawn(monkeypatch, b, Screen(status=1))
    assert "waiting for 1" in words
    assert s8_frame.signature(1, b) != s8_frame.signature(1, bridge(sync=True)), "it is drawn at once"
    _, words, _ = drawn(monkeypatch, b, Screen(status=2))
    assert "waiting for 1" not in words and "SYNC" in words
    assert 1 not in b["keys"].waiting, "once it runs, a later stop does not wait again"


def test_a_cancelled_recording_is_said_as_that(monkeypatch):
    order = {"quelle": "container/5", "zustand": "gescheitert", "grund": "cancelled", "track": 5}
    _, words, _ = drawn(monkeypatch, bridge(), Screen(failed=order))
    assert "REC E cancelled" in words
    _, words, _ = drawn(monkeypatch, bridge(), Screen(failed=dict(order, grund="deck_voll")))
    assert "REC E failed: its track is full" in words


def test_a_recording_that_landed_names_its_track_and_row(monkeypatch):
    order = {"quelle": "container/5", "zustand": "fertig", "track": 5, "zelle": 3}
    _, words, _ = drawn(monkeypatch, bridge(), Screen(finished=order))
    assert "REC E in track 5, row 3" in words
    _, words, _ = drawn(monkeypatch, bridge(), Screen(finished=dict(order, quelle="master")))
    assert not starts(words, "REC ")
