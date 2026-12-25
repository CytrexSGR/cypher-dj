# Tests of mk2_box: pad/track mapping, velocity, place, running step, pad LEDs, PAD mode of the Box. Pure, no I/O.
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import konsole  # noqa: E402
import mk2_box as B  # noqa: E402
from nidrv import Event  # noqa: E402


def eintrag(typ="takt16", n=16, farbe=5, lauf=None):
    return {"typ": typ, "spuren": [{"spur_id": f"s{k}", "name": f"T{k}", "lauf": lauf if k == 1 else None,
                                    "zellen": [{"id": "z", "name": "A", "farbe": farbe, "laenge_beats": 4}] + [None] * 15}
                                   for k in range(1, n + 1)]}


def projekt(noten_je_spur):
    return {"spuren": [{"id": sid, "mzellen": [{"noten": [{"beat": b, "ton": 60, "vel": 100, "laenge": 0.25} for b in bs]}]}
                       for sid, bs in noten_je_spur.items()]}


class FakeNetz:
    def __init__(self, stand=None, projekt=None, beat=None, fokus=None):
        self.noten = []
        self.posts = []
        self.s = {"stand": stand or {}, "fokus_spur_id": fokus, "projekt": projekt}
        self.b = beat
        self.lage, self.uhr = self, self

    def note(self, platz, spur, ton, vel):
        self.noten.append((platz, spur, ton, vel))

    def post(self, pfad, body):
        self.posts.append((pfad, body))
        return {"ok": True}

    def sicht(self):
        return self.s

    def beat(self, jetzt):
        return self.b


def pad(kind, i, v):
    return Event(kind, index=i, value=v)


def test_pad_to_track_mapping():
    assert B.PAD_SPUR(12) == 1 and B.PAD_SPUR(0) == 13 and B.PAD_SPUR(3) == 16
    assert sorted(B.PAD_SPUR(i) for i in range(16)) == list(range(1, 17))


def test_ort():
    stand = {"1": None, "2": eintrag(), "3": eintrag(), "4": None}
    assert B.ort(stand, "s5", None) == 2
    stand["3"]["spuren"][0]["spur_id"] = "x"
    assert B.ort(stand, "x", None) == 3
    assert B.ort(stand, "unknown", 3) == 3
    assert B.ort(stand, "unknown", 4) == 2      # alt holds no machine: lowest filled place
    assert B.ort({"1": None, "2": None}, "s1", 1) is None
    assert B.ort({}, None, None) is None


def test_geschwindigkeit():
    assert B.geschwindigkeit(3331) == 127 and B.geschwindigkeit(200) == 1 and B.geschwindigkeit(0) == 1
    assert B.geschwindigkeit(9999) == 127
    assert 1 < B.geschwindigkeit(900) < 127


def test_anschlag_peak_after_a_falling_sample():
    a = B.Anschlag()
    a.neu(12, 300)
    assert a.probe(12, 900) is None
    assert a.probe(12, 700) == B.geschwindigkeit(900)
    assert a.probe(12, 800) is None            # decided: later samples are ignored
    assert a.aus(12) is None


def test_anschlag_decides_after_four_samples_and_aus_gives_the_undecided_peak():
    a = B.Anschlag()
    a.neu(1, 300)
    assert [a.probe(1, p) for p in (400, 500)] == [None, None]
    assert a.probe(1, 600) == B.geschwindigkeit(600)
    a.neu(2, 500)
    assert a.aus(2) == B.geschwindigkeit(500)


def test_aktuelles_muster():
    assert B.aktuelles_muster({"wartend": {"muster": 4}, "muster": 2}, 7) == 4
    assert B.aktuelles_muster({"muster": 2}, 7) == 2
    assert B.aktuelles_muster(None, 7) == 7
    assert B.aktuelles_muster(None, None) == 1


def test_lauf_schritt_matches_the_page():
    z = {"laenge_beats": 4}
    lauf = {"muster": 1, "ab_beat": 8}
    assert B.lauf_schritt(lauf, z, 8) == 0
    assert B.lauf_schritt(lauf, z, 9.3) == 5               # floor(1.3 / 4 * 16)
    assert B.lauf_schritt(lauf, z, 12.0) == 0              # wraps after one cell
    assert B.lauf_schritt(lauf, {"laenge_beats": 4, "tempo_faktor": 2}, 8.6) == 4   # P = 2: floor(0.6 / 2 * 16)
    assert B.lauf_schritt(lauf, z, 7.9) is None            # before the start
    assert B.lauf_schritt({"muster": None, "ab_beat": 0}, z, 1) is None
    assert B.lauf_schritt(None, z, 1) is None and B.lauf_schritt(lauf, None, 1) is None
    assert B.lauf_schritt(lauf, z, None) is None and B.lauf_schritt(lauf, z, float("nan")) is None


def test_noten_schritte():
    p = projekt({"s1": [0.0, 0.75, 0.7499999999, 1.5]})
    assert B.noten_schritte(p, "s1", 1) == {0, 3, 6}
    assert B.noten_schritte(p, "s1", 2) == set()
    assert B.noten_schritte(p, "nope", 1) == set() and B.noten_schritte(None, "s1", 1) == set()


def farbe_von(f, i):
    return tuple(f[1 + 3 * i:4 + 3 * i])


def test_pad_rahmen_rb338_lights_only_two_pads():
    f = B.pad_rahmen({"eintrag": eintrag("rb338", 2), "projekt": None, "beat": None, "gewaehlt": 1, "slot": None})
    assert len(f) == 49 and f[0] == 0x80
    lit = [i for i in range(16) if any(farbe_von(f, i))]
    assert lit == [12, 13]


def test_pad_rahmen_colours():
    e = eintrag(lauf={"muster": 1, "ab_beat": 0})
    p = projekt({"s1": [0.0], "s2": [], "s3": [1.0]})
    kw = {"eintrag": e, "projekt": p, "gewaehlt": 3, "slot": None}
    f = B.pad_rahmen({**kw, "beat": 0.0})            # running step 0 holds the note of track 1: full colour
    assert farbe_von(f, 12) == (25, 110, 35)
    assert farbe_von(f, 13) == (12, 12, 12)          # track 2: no notes, dim white
    assert farbe_von(f, 14) == (13, 60, 19)            # track 3 selected, notes: 55 %
    f = B.pad_rahmen({**kw, "beat": 2.0})            # step 8: track 1 has notes, none running
    assert farbe_von(f, 12) == (8, 38, 12)
    f = B.pad_rahmen({**kw, "beat": 0.0, "gehalten": {12}})
    assert farbe_von(f, 12) == (127, 127, 127)
    f = B.pad_rahmen({**kw, "beat": None, "eintrag": eintrag(farbe=None)})
    assert any(farbe_von(f, 12)) is True


def box(netz, **kw):
    b = B.Box(netz, lambda *a: None, sender=lambda f: f(), **kw)   # the sender runs inline: the tests have no thread
    return b


def test_box_hit_and_release_on_takt16():
    n = FakeNetz({"2": eintrag()})
    b = box(n)
    b.pad(pad("pad_down", 12, 300))
    assert n.noten == []                                   # undecided after one sample
    b.pad(pad("pad_aftertouch", 12, 900))
    b.pad(pad("pad_aftertouch", 12, 700))
    v = B.geschwindigkeit(900)
    assert n.noten == [(2, 1, 60, v)]
    b.pad(pad("pad_up", 12, 0))
    assert n.noten == [(2, 1, 60, v), (2, 1, 60, 0)]


def test_box_release_before_decision_sends_on_then_off():
    n = FakeNetz({"1": eintrag("rb338", 2)})
    b = box(n)
    b.pad(pad("pad_down", 13, 500))
    b.pad(pad("pad_up", 13, 0))
    assert n.noten == [(1, 2, 36, B.geschwindigkeit(500)), (1, 2, 36, 0)]


def test_box_pads_beyond_the_track_count_and_no_place_do_nothing():
    n = FakeNetz({"1": eintrag("rb338", 2)})
    b = box(n)
    b.pad(pad("pad_down", 0, 900))
    b.pad(pad("pad_up", 0, 0))
    n2 = FakeNetz({})
    b2 = box(n2)
    b2.pad(pad("pad_down", 12, 900))
    b2.pad(pad("pad_aftertouch", 12, 100))
    b2.pad(pad("pad_up", 12, 0))
    assert n.noten == [] and n2.noten == []
    assert set(b2.rahmen()[1:]) == {0}


def test_select_plus_pad_selects_the_track_without_sound():
    n = FakeNetz({"2": eintrag()})
    b = box(n)
    assert b.taste(Event("button", name="select", value=True)) is True
    b.pad(pad("pad_down", 14, 900))
    b.pad(pad("pad_aftertouch", 14, 100))
    b.pad(pad("pad_up", 14, 0))
    assert b.taste(Event("button", name="select", value=False)) is True
    assert n.noten == [] and b.gewaehlt == 3
    assert b.taste(Event("button", name="browse", value=True)) is False      # a key the groovebox does not use goes on to the desk
    assert b.taste(Event("button", name="pad_mode", value=True)) is True


def test_rahmen_none_when_unchanged():
    n = FakeNetz({"2": eintrag()}, projekt({"s1": [0.0]}))
    b = box(n)
    first = b.rahmen()
    assert first is not None and len(first) == 49
    b.tick(1.0)
    assert b.rahmen() is None
    n.s = {**n.s, "projekt": projekt({"s1": []})}
    assert b.rahmen() is not None


def taste(b, name, v=True):
    return b.taste(Event("button", name=name, value=v))


def test_step_button_toggles_the_mode_and_its_led():
    b = box(FakeNetz({"1": eintrag()}))
    modus_leds = lambda: (b.knopf_leds()["pad_mode"], b.knopf_leds()["step"])
    assert modus_leds() == (127, 16)
    assert taste(b, "step") is True and b.modus == "step" and modus_leds() == (16, 127)
    assert taste(b, "step", False) is True and b.modus == "step"      # the release changes nothing
    assert taste(b, "step") is True and b.modus == "pad" and modus_leds() == (127, 16)
    taste(b, "step")
    assert taste(b, "pad_mode") is True and b.modus == "pad"
    assert taste(b, "step_left") is False                             # in PAD mode the page buttons are not the box's


def test_step_hit_posts_the_step_of_the_page():
    n = FakeNetz({"2": eintrag("takt16", 16, lauf={"muster": 3, "ab_beat": 0})})
    b = box(n)
    b.gewaehlt = 5
    taste(b, "step")
    b.pad(pad("pad_down", 0, 900))                       # top-left pad = step 1 on page 0
    b.pad(pad("pad_up", 0, 0))
    assert n.posts == [("/maschine/schritt", {"platz": 2, "spur": 5, "slot": 1, "schritt": 1})]
    assert n.noten == []                                  # STEP mode plays nothing


def test_step_hit_on_an_entry_without_tracks_is_silent():
    # an entry with no tracks (empty list, a missing key, None) must not raise in STEP mode: it does nothing, as before the step hit counted beyond the tracks
    for e in ({"typ": "rawline", "spuren": []}, {"typ": "rawline"}, {"typ": "rawline", "spuren": None}):
        n = FakeNetz({"2": e})
        b = box(n)
        taste(b, "step")
        b.pad(pad("pad_down", 0, 900))
        b.pad(pad("pad_up", 0, 0))
        assert n.posts == [] and n.noten == [], e


def test_step_hit_on_page_1_of_a_long_cell_and_the_slot_of_the_track():
    e = eintrag("takt16", 16, lauf={"muster": 3, "ab_beat": 0})
    e["spuren"][0]["zellen"][2] = {"id": "z3", "name": "C", "farbe": 0, "laenge_beats": 8}   # 32 steps = 2 pages
    n = FakeNetz({"1": e})
    b = box(n)
    taste(b, "step")
    taste(b, "step_right")
    assert b.seite == 1
    b.pad(pad("pad_down", 3, 900))
    assert n.posts == [("/maschine/schritt", {"platz": 1, "spur": 1, "slot": 3, "schritt": 20})]


def test_step_right_stops_at_the_last_page_of_a_four_beat_cell():
    b = box(FakeNetz({"1": eintrag()}))
    taste(b, "step")
    taste(b, "step_right")
    assert b.seite == 0
    taste(b, "step_left")
    assert b.seite == 0
    e = eintrag()
    e["spuren"][0]["zellen"][0]["laenge_beats"] = 16     # 64 steps = 4 pages
    b = box(FakeNetz({"1": e}))
    taste(b, "step")
    for _ in range(9):
        taste(b, "step_right")
    assert b.seite == 3
    taste(b, "step_left")
    assert b.seite == 2


def test_step_hit_clamps_the_track_and_select_or_no_place_posts_nothing():
    n = FakeNetz({"1": eintrag()})
    b = box(n)
    taste(b, "step")
    b.gewaehlt = 20                                       # beyond the tracks: clamps to the last track
    b.pad(pad("pad_down", 3, 900))
    assert n.posts == [("/maschine/schritt", {"platz": 1, "spur": 16, "slot": 1, "schritt": 4})]
    n.posts.clear()
    taste(b, "select")
    b.pad(pad("pad_down", 12, 900))                       # SELECT held: a track pick, also in STEP mode
    taste(b, "select", False)
    assert n.posts == [] and b.gewaehlt == 1
    n2 = FakeNetz({})
    b3 = box(n2)
    taste(b3, "step")
    b3.pad(pad("pad_down", 0, 900))
    assert n2.posts == []


def test_step_frame_colours_and_page():
    e = eintrag(lauf={"muster": 1, "ab_beat": 0})
    p = projekt({"s1": [0.0, 0.75], "s2": [1.0]})
    n = FakeNetz({"1": e}, p, beat=0.0)
    b = box(n)
    taste(b, "step")
    f = b.rahmen()
    assert f[0] == 0x80 and len(f) == 49
    assert farbe_von(f, 0) == (127, 127, 127)            # running step 1 (beat 0) of the selected track 1: white
    assert farbe_von(f, 1) == (12, 12, 12)               # no trig: dim white
    assert farbe_von(f, 3) == (25, 110, 35)                # trig at step 4: track colour
    n.b = 0.5
    f = b.rahmen()
    assert farbe_von(f, 0) == (25, 110, 35) and farbe_von(f, 2) == (127, 127, 127)   # step 1 is a trig; step 3 runs
    b.gewaehlt = 2
    f = b.rahmen()
    assert farbe_von(f, 4) == (25, 110, 35) and farbe_von(f, 0) == (12, 12, 12)      # track 2 has a trig at step 5; no run
    b.seite = 1                                          # a 4-beat cell has no page 1: the page falls back to the last one
    b.gewaehlt = 1
    f = b.rahmen()
    assert b.seite == 0 and farbe_von(f, 3) == (25, 110, 35)
    e["spuren"][0]["zellen"][0]["laenge_beats"] = 2      # 8 steps: pads 8..15 are beyond the cell and dark
    n.s = {**n.s, "stand": {"1": e}}
    f = b.rahmen()
    assert set(f[1 + 3 * 8:]) == {0} and farbe_von(f, 7) == (12, 12, 12)


# -- slice 3: PLAY, RESTART, group buttons, CONTROL ------------------------------------------------------------------------

def stand_mit_slots(gefuellt=(1, 3), lauf=None, typ="takt16"):
    """A place whose track 1 holds the given slots (1..16); `lauf` is the place-level run state."""
    e = eintrag(typ, 4)
    zellen = [None] * 16
    for k in gefuellt:
        zellen[k - 1] = {"id": f"z{k}", "name": "A", "farbe": 5, "laenge_beats": 4}
    e["spuren"][0]["zellen"] = zellen
    for sp in e["spuren"][1:]:
        sp["zellen"] = [None] * 16
    e["lauf"] = lauf or {"muster": None, "ab_beat": 0, "wartend": None}
    return e


def test_play_on_a_stopped_place_starts_the_selected_slot():
    n = FakeNetz({"1": stand_mit_slots()})
    b = box(n)
    taste(b, "group_c")                                   # slot 3
    n.posts.clear()
    assert taste(b, "play") is True
    assert n.posts == [("/maschine/start", {"platz": 1, "muster": 3})]
    taste(b, "play", False)
    assert len(n.posts) == 1                              # the release posts nothing


def test_play_without_a_selected_slot_takes_the_first_filled_slot():
    n = FakeNetz({"1": stand_mit_slots(gefuellt=(5, 7))})
    b = box(n)
    taste(b, "play")
    assert n.posts == [("/maschine/start", {"platz": 1, "muster": 5})]


def test_play_on_a_playing_place_stops_it_but_not_while_a_stop_is_pending():
    n = FakeNetz({"2": stand_mit_slots(lauf={"muster": 1, "ab_beat": 0, "wartend": None})})
    b = box(n)
    taste(b, "play")
    assert n.posts == [("/maschine/stopp", {"platz": 2})]
    n.posts.clear()
    n.s = {**n.s, "stand": {"2": stand_mit_slots(lauf={"muster": 1, "ab_beat": 0, "wartend": {"muster": None, "ab_beat": 8}})}}
    taste(b, "play")
    assert n.posts == [("/maschine/start", {"platz": 2, "muster": 1})]


def test_restart_relaunches_the_selected_slot_and_nothing_without_a_place():
    n = FakeNetz({"1": stand_mit_slots(lauf={"muster": 3, "ab_beat": 0, "wartend": None})})
    b = box(n)
    taste(b, "group_c")
    n.posts.clear()
    assert taste(b, "restart") is True
    assert n.posts == [("/maschine/start", {"platz": 1, "muster": 3})]
    n2 = FakeNetz({})
    b2 = box(n2)
    assert taste(b2, "play") is True and taste(b2, "restart") is True and n2.posts == []


def test_group_selects_a_slot_and_launches_it_only_while_the_place_plays():
    n = FakeNetz({"1": stand_mit_slots()})
    b = box(n)
    assert taste(b, "group_b") is True and b.slot == 2 and n.posts == []
    n.s = {**n.s, "stand": {"1": stand_mit_slots(lauf={"muster": 1, "ab_beat": 0, "wartend": None})}}
    taste(b, "group_d")
    assert b.slot == 4 and n.posts == [("/maschine/start", {"platz": 1, "muster": 4})]
    taste(b, "group_d", False)
    assert len(n.posts) == 1


def test_shift_plus_group_b_selects_slot_10():
    b = box(FakeNetz({"1": stand_mit_slots()}))
    assert taste(b, "shift") is True
    taste(b, "group_b")
    assert b.slot == 10
    taste(b, "shift", False)
    taste(b, "group_b")
    assert b.slot == 2


def gruppen_farbe(f, k):
    return tuple(f[1 + 6 * k:4 + 6 * k]), tuple(f[4 + 6 * k:7 + 6 * k])


def test_group_leds_dark_for_empty_dim_filled_bright_selected_full_playing():
    n = FakeNetz({"1": stand_mit_slots(gefuellt=(1, 3), lauf={"muster": 1, "ab_beat": 0, "wartend": None})})
    b = box(n)
    taste(b, "group_c")
    n.s = {**n.s, "stand": {"1": stand_mit_slots(gefuellt=(1, 3), lauf={"muster": 1, "ab_beat": 0, "wartend": None})}}
    f = b.rahmen_gruppen()
    assert len(f) == 57 and f[0] == 0x81
    dunkel, ein = gruppen_farbe(f, 1)                     # slot 2 is empty
    assert dunkel == (0, 0, 0) == ein
    spielt = max(gruppen_farbe(f, 0)[0])                  # slot 1 plays
    gewaehlt = max(gruppen_farbe(f, 2)[0])                # slot 3 is selected (filled)
    assert spielt > gewaehlt > 0
    n.s = {**n.s, "stand": {"1": stand_mit_slots(gefuellt=(1, 3, 4))}}
    f2 = b.rahmen_gruppen()
    assert 0 < max(gruppen_farbe(f2, 3)[0]) < max(gruppen_farbe(f2, 2)[0])     # slot 4 filled: dim, slot 3 selected: bright
    assert b.rahmen_gruppen() is None                    # unchanged
    assert len(b.rahmen_gruppen(erzwingen=True)) == 57


def test_control_switches_to_desk_mode_where_groups_and_transport_are_the_desks():
    n = FakeNetz({"1": stand_mit_slots()})
    b = box(n)
    assert taste(b, "control") is True and b.desk is True and b.knopf_leds()["control"] == 127
    for name in ("group_b", "play", "restart", "shift"):
        assert taste(b, name) is False
    assert b.slot is None and n.posts == [] and b.rahmen_gruppen(erzwingen=True) is None
    b.pad(pad("pad_down", 12, 900))                       # the pads still play
    b.pad(pad("pad_up", 12, 0))
    assert [x[3] for x in n.noten][-1] == 0 and len(n.noten) == 2
    taste(b, "control")
    assert b.desk is False and b.knopf_leds()["control"] == 16 and taste(b, "group_b") is True


def transport(b):
    f = b.rahmen_gruppen(erzwingen=True)
    return dict(zip(("restart", "step_left", "step_right", "grid", "play", "rec", "erase", "shift"), f[49:]))


def test_transport_lamps_full_runs_dim_does_something_dark_nothing():
    n = FakeNetz({})
    b = box(n)
    assert transport(b)["play"] == transport(b)["restart"] == 0          # no machine on the place
    n = FakeNetz({"1": stand_mit_slots(gefuellt=())})
    b = box(n)
    assert transport(b)["play"] == 0                                      # nothing to play
    n = FakeNetz({"1": stand_mit_slots()})
    b = box(n)
    t = transport(b)
    assert (t["play"], t["restart"], t["shift"]) == (16, 16, 16)
    assert t["grid"] == 0                                                 # a key without a function
    assert (t["rec"], t["erase"]) == (16, 16)                             # REC and ERASE do something on a machine
    n.s = {**n.s, "stand": {"1": stand_mit_slots(lauf={"muster": 1, "ab_beat": 0, "wartend": None})}}
    assert transport(b)["play"] == 127
    taste(b, "shift")
    assert transport(b)["shift"] == 127


def test_page_lamps_only_where_there_is_a_page():
    e = eintrag(n=1)
    e["spuren"][0]["zellen"][0]["laenge_beats"] = 8                       # 32 steps: two pages
    b = box(FakeNetz({"1": e}))
    assert (transport(b)["step_left"], transport(b)["step_right"]) == (0, 0)   # PAD mode has no pages
    taste(b, "step")
    assert (transport(b)["step_left"], transport(b)["step_right"]) == (0, 16)
    taste(b, "step_right")
    assert (transport(b)["step_left"], transport(b)["step_right"]) == (16, 0)


def test_the_keys_above_the_displays_are_dark_without_knob_pages_and_the_desks_on_control():
    b = box(FakeNetz({"1": eintrag()}))                                   # a netz without knob pages
    assert taste(b, "top_3") is True and b.knopf_leds()["top_1"] == 0      # swallowed and dark: no hidden page change
    taste(b, "control")
    assert taste(b, "top_3") is False and "top_1" not in b.knopf_leds()


def test_default_pitch_is_36_for_the_bass_types_and_60_otherwise():
    for typ, ton in (("rawline", 36), ("lowline", 36), ("rb338", 36), ("takt16", 60), ("frei", 60)):
        n = FakeNetz({"1": eintrag(typ, 1)})
        b = box(n)
        b.pad(pad("pad_down", 12, 900))
        b.pad(pad("pad_aftertouch", 12, 900))
        b.pad(pad("pad_aftertouch", 12, 700))
        assert n.noten == [(1, 1, ton, B.geschwindigkeit(900))], typ
        b.pad(pad("pad_up", 0 + 12, 0))
        assert n.noten[-1] == (1, 1, ton, 0), typ


def test_rawline_one_track_pad_lights_and_step_toggles_through_the_route():
    n = FakeNetz({"3": eintrag("rawline", 1, lauf={"muster": 2, "ab_beat": 0})})
    b = box(n)
    f = b.rahmen()
    assert [i for i in range(16) if any(farbe_von(f, i))] == [12]
    taste(b, "step")
    b.pad(pad("pad_down", 5, 900))
    b.pad(pad("pad_up", 5, 0))
    assert n.posts == [("/maschine/schritt", {"platz": 3, "spur": 1, "slot": 2, "schritt": 6})]
    assert n.noten == []


def test_machine_place_loops_follow_the_source():
    text = (Path(__file__).resolve().parents[1] / "mk2_box.py").read_text(encoding="utf-8")
    loops = [z for z in text.split("\n") if z.strip() == "for n in range(1, konsole.MACHINE_PLACES + 1):"]
    assert len(loops) == 2, "mk2_box.py ort() walks every machine place of pult.json"


def test_ort_finds_a_machine_on_every_machine_place():
    eintrag = {"spuren": [{"spur_id": "m"}]}
    for platz in range(1, konsole.MACHINE_PLACES + 1):
        assert B.ort({str(platz): eintrag}, "m", None) == platz
        assert B.ort({str(platz): eintrag}, None, None) == platz
