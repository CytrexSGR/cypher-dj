# Stem mute and solo of the deck keys (the buttons under the screen): a mute goes over the fader row itself, so it needs no lock
# on the core's controls, and fader moves are held back while a stem is muted. Fake reports, no device, no network.
import pytest

import s8_fake
import s8_map as K

KANAL = K.SEITE
FADERS = {name: (kanal, cc) for name, _, kanal, cc, _ in K.analog() if "_fader_" in name and name.startswith(("left", "right"))}
RAW_HALF = 2039  # a raw fader position that is 7-bit 63


def cc(side, n, value):
    """The MIDI message of stem fader n (1..4) of a side."""
    kanal, nr = FADERS[f"{side}_fader_{n}"]
    return bytes([0xB0 | (kanal - 1), nr, value])


def desk(positions=None):
    """A desk whose faders have reported `positions` ({side_fader_n: raw value}); what that first report sent is dropped."""
    g = s8_fake.Geraet()
    if positions is not None:
        g.analog(positions)
    g.midi.clear()
    return g


def v7(raw):
    return K.zu_7bit(raw, "lin")


@pytest.mark.parametrize("side", ["left", "right"])
@pytest.mark.parametrize("n", [1, 2, 3, 4])
def test_mute_and_unmute_go_over_the_fader_row(side, n):
    g = desk({f"{side}_fader_{n}": RAW_HALF})
    g.druecke(f"{side}_on_{n}")
    assert g.midi == [cc(side, n, v7(RAW_HALF)), cc(side, n, 0)], "mute: the position, then the bottom"
    g.midi.clear()
    g.druecke(f"{side}_on_{n}")
    assert g.midi == [cc(side, n, 0), cc(side, n, v7(RAW_HALF))], "unmute: the bottom, then the position"
    assert g.aufrufe == [], "no page server call"


def test_a_muted_fader_is_held_back_and_the_unmute_takes_its_new_place():
    g = desk({"left_fader_2": RAW_HALF})
    g.druecke("left_on_2")
    g.midi.clear()
    g.analog({"left_fader_2": 3500})
    assert not [m for m in g.midi if m[1] == cc("left", 2, 0)[1] and m[0] == cc("left", 2, 0)[0]]
    g.midi.clear()
    g.druecke("left_on_2")
    assert g.midi == [cc("left", 2, 0), cc("left", 2, v7(3500))]


def test_the_other_faders_keep_sending_while_one_is_muted():
    g = desk({"left_fader_1": RAW_HALF})
    g.druecke("left_on_1")
    g.midi.clear()
    g.analog({"left_fader_1": 100, "left_fader_3": 3000})
    assert cc("left", 3, v7(3000)) in g.midi
    assert not [m for m in g.midi if m[:2] == cc("left", 1, 0)[:2]]


@pytest.mark.parametrize("raw", [0, 40])
def test_a_mute_from_the_bottom_of_the_fader_still_reaches_the_core(raw):
    """The core drops a position that did not change: from the bottom the fader is lifted a little first."""
    g = desk({"left_fader_1": raw})
    g.druecke("left_on_1")
    first, second = g.midi
    assert first[2] > v7(raw) and second == cc("left", 1, 0)
    g.midi.clear()
    g.druecke("left_on_1")
    assert g.midi == [cc("left", 1, 0), cc("left", 1, v7(raw))]


def test_a_fader_that_never_reported_counts_as_full():
    g = desk()
    g.druecke("right_on_4")
    assert g.midi == [cc("right", 4, 127), cc("right", 4, 0)]
    g.midi.clear()
    g.druecke("right_on_4")
    assert g.midi == [cc("right", 4, 0), cc("right", 4, 127)]


def fader_values(g):
    """The fader messages that went to the core (a held SHIFT also goes out, as a note)."""
    return [m for m in g.midi if m[0] & 0xF0 == 0xB0]


DECK = {"left": 1, "right": 2}


def muted(g, side):
    """The stems (1..4) of a side's deck that the desk holds muted."""
    return {n for n in (1, 2, 3, 4) if g.b.keys.is_muted(DECK[side], n)}


def test_shift_and_a_button_solos_that_stem_and_a_second_press_releases_it():
    g = desk({"left_fader_1": RAW_HALF, "left_fader_2": RAW_HALF, "left_fader_3": RAW_HALF, "left_fader_4": RAW_HALF})
    g.druecke("left_shift", "left_on_2")
    assert muted(g, "left") == {1, 3, 4} and muted(g, "right") == set()
    assert fader_values(g) == [m for n in (1, 3, 4) for m in (cc("left", n, v7(RAW_HALF)), cc("left", n, 0))]
    g.midi.clear()
    g.druecke("left_shift", "left_on_2")
    assert muted(g, "left") == set()
    assert fader_values(g) == [m for n in (1, 3, 4) for m in (cc("left", n, 0), cc("left", n, v7(RAW_HALF)))]


def test_solo_of_a_muted_stem_brings_it_back_and_moves_the_solo():
    g = desk({f"left_fader_{n}": RAW_HALF for n in (1, 2, 3, 4)})
    g.druecke("left_on_1")
    g.druecke("left_shift", "left_on_1")
    assert muted(g, "left") == {2, 3, 4}
    g.druecke("left_shift", "left_on_3")
    assert muted(g, "left") == {1, 2, 4}


@pytest.mark.parametrize("view", ["studio", "seq"])
def test_the_stem_buttons_work_outside_the_loops_view(view):
    g = desk()
    g.b.stand["ansicht"][1] = view
    g.druecke("left_on_1")
    assert muted(g, "left") == {1}


def test_in_the_loops_view_the_buttons_mute_loop_tracks_not_stems():
    g = desk()
    g.b.stand["ansicht"][1] = "loops"
    g.druecke("left_on_1")
    assert muted(g, "left") == set() and g.midi == []


def test_every_mute_message_hits_a_stem_row_of_the_map():
    import json
    rows = {(e["nachricht"]["kanal"], e["nachricht"]["nr"]): e["ziel"]
            for e in json.loads(s8_fake.PULT_JSON.read_text())["eintraege"] if e["nachricht"]["typ"] == "cc"}
    for side in ("left", "right"):
        for n in (1, 2, 3, 4):
            g = desk()
            g.druecke(f"{side}_on_{n}")
            targets = {rows[((m[0] & 0x0F) + 1, m[1])] for m in g.midi}
            assert len(targets) == 1 and "/stem/" in targets.pop()


# -- the marks follow the core -------------------------------------------------------------------------------------------

def core(silent=()):
    """What the core holds for every stem row: {(deck, stem): dB}, -200 for the rows named in `silent`."""
    return {(d, n): -200.0 if (d, n) in silent else 0.0 for d in (1, 2) for n in (1, 2, 3, 4)}


def all_faders(raw=RAW_HALF, **other):
    return dict({f"{side}_fader_{n}": raw for side in ("left", "right") for n in (1, 2, 3, 4)}, **other)


def test_a_new_track_on_the_deck_drops_its_mute_marks_and_frees_the_fader():
    g = desk(all_faders())
    g.druecke("left_on_2")
    g.druecke("right_on_3")
    g.b.keys.follow(None, {1: "track a", 2: "track b"})
    assert muted(g, "left") == {2}, "the first sight of a deck changes nothing"
    g.b.keys.follow(None, {1: "track c", 2: "track b"})
    assert muted(g, "left") == set() and muted(g, "right") == {3}
    g.midi.clear()
    g.analog(all_faders(left_fader_2=3000))
    assert cc("left", 2, v7(3000)) in g.midi
    g.midi.clear()
    g.druecke("left_on_2")
    assert g.midi == [cc("left", 2, v7(3000)), cc("left", 2, 0)], "the first press mutes"


def test_a_mark_goes_when_the_core_holds_the_stem_audible_again():
    g = desk(all_faders())
    g.b.keys.follow(core(), {})
    g.druecke("left_on_2")
    g.b.keys.follow(core(), {})                # the answer of the core is not there yet
    assert muted(g, "left") == {2}
    g.b.keys.follow(core({(1, 2)}), {})
    assert muted(g, "left") == {2}
    g.b.keys.follow(core(), {})                # the same track loaded again, or the page opened the stem
    assert muted(g, "left") == set()


def test_after_a_restart_the_desk_takes_over_the_stems_the_core_holds_silent():
    g = desk(all_faders(left_fader_3=0))
    g.b.keys.follow(core({(1, 1), (1, 3), (2, 4)}), {})
    assert muted(g, "left") == {1}, "stem 3 is silent because its fader is down, not muted"
    assert muted(g, "right") == {4}
    g.midi.clear()
    g.druecke("left_on_1")
    assert g.midi == [cc("left", 1, 0), cc("left", 1, v7(RAW_HALF))]
    g.b.keys.follow(core({(1, 2)}), {})
    assert muted(g, "left") == set(), "taken over once, at the start"


def test_the_takeover_waits_until_the_faders_and_the_core_have_spoken():
    g = desk()
    g.b.keys.follow(core({(1, 1)}), {})
    g.analog(all_faders())
    g.b.keys.follow(None, {})
    assert muted(g, "left") == set()
    g.b.keys.follow(core({(1, 1)}), {})
    assert muted(g, "left") == {1}


# -- a track without stems -------------------------------------------------------------------------------------------------

class Studio:
    """What the screen loop knows about the loaded versions."""

    def __init__(self, stems):
        self.stems = stems

    def has_stems(self, deck):
        return self.stems.get(deck)


def test_a_track_without_stems_takes_neither_mute_nor_solo():
    g = desk(all_faders())
    g.b.stand["studio"] = Studio({1: False, 2: True})
    g.druecke("left_on_1")
    g.druecke("left_shift", "left_on_2")
    assert muted(g, "left") == set() and fader_values(g) == []
    g.druecke("right_on_1")
    assert muted(g, "right") == {1}


def test_while_the_version_is_unknown_the_keys_work():
    g = desk(all_faders())
    g.b.stand["studio"] = Studio({})
    g.druecke("left_on_1")
    assert muted(g, "left") == {1}


def test_a_page_server_that_starts_again_drops_no_mark():
    """Its state is empty at first: no deck has a track and no stem row has been reported."""
    g = desk(all_faders())
    g.b.keys.follow(core(), {1: "track a"})
    g.druecke("left_on_2")
    g.b.keys.follow(core({(1, 2)}), {1: "track a"})
    g.b.keys.follow({}, {1: None})
    g.b.keys.follow({}, {1: "track a"})
    assert muted(g, "left") == {2}
    g.b.keys.follow({}, {1: "track b"})
    assert muted(g, "left") == set(), "a track that really is another one still counts"


def test_a_stem_silenced_elsewhere_after_the_start_is_not_taken_for_a_mute():
    g = desk(all_faders())
    g.b.keys.follow({}, {})                      # the first picture: every row at its default
    g.b.keys.follow(core({(1, 4)}), {})
    assert muted(g, "left") == set()
