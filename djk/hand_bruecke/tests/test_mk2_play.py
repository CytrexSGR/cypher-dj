# Tests of the MK2 played as an instrument: pad layouts, NOTE REPEAT, MUTE, SOLO, ERASE, REC, SWING and TEMPO, and that no pressed key hangs. Pure, no device.
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import mk2_image as G  # noqa: E402
import mk2_box as B  # noqa: E402
import mk2_pads as P  # noqa: E402
from nidrv import Event  # noqa: E402

SCALES = {"minor": [0, 2, 3, 5, 7, 8, 10], "major": [0, 2, 4, 5, 7, 9, 11]}
NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
DRUMS = [{"ton": t, "name": n} for t, n in ((36, "Kick"), (37, "Rim"), (38, "Snare"), (39, "Clap"), (42, "Closed Hat"))]


def eintrag(typ="takt16", n=16, lauf=None, swing=50, aufnahme=None, mute=()):
    return {"typ": typ, "swing": swing, "kanal": {str(k): {"mute": k in mute} for k in range(1, n + 1)},
            "spuren": [{"spur_id": f"s{k}", "name": f"T{k}", "lauf": lauf, "aufnahme": aufnahme,
                        "zellen": [{"id": "z", "name": "A", "farbe": 5, "laenge_beats": 4}] + [None] * 15} for k in range(1, n + 1)]}


def info(auto="tracks", layouts=None, **kw):
    return {"auto": auto, "layouts": layouts or [auto], "ton": 60, "bass": False, "voices": 1, "drums": None, "slices": 0, **kw}


def pads_antwort(spuren, key=None, platz=1):
    return (platz, {"platz": platz, "key": key, "scales": SCALES, "names": NAMES,
                    "spuren": [{"spur": k, "spur_id": f"s{k}", "key": f"s{k}/g", **i} for k, i in enumerate(spuren, 1)]})


class Netz:
    def __init__(self, e, infos=None, projekt=None, beat=None, bpm=145.0, harmonie=None, key=None):
        self.noten, self.posts = [], []
        self.s = {"stand": {"1": e}, "fokus_spur_id": None, "projekt": projekt, "harmonie": harmonie,
                  "pads": pads_antwort(infos, key) if infos else None}
        self.b, self.tempo = beat, bpm
        self.lage, self.uhr = self, self

    def note(self, platz, spur, ton, vel, repeat=None):
        self.noten.append((spur, ton, vel) if repeat is None else (spur, ton, vel, round(repeat, 4)))

    def post(self, pfad, body, timeout=None):
        self.posts.append((pfad, body))
        return {"ok": True}

    def sicht(self):
        return self.s

    def beat(self, jetzt):
        return self.b

    def bpm(self, jetzt):
        return self.tempo


def box(netz):
    b = B.Box(netz, lambda *a: None, sender=lambda f: f())
    b.slow = lambda f: f()
    b.jetzt = 10.0
    return b


def taste(b, name, v=True):
    return b.taste(Event("button", name=name, value=v))


def druck(b, k, p, kind="pad_down"):
    """Pad with printed number k."""
    i = next(i for i in range(16) if P.pad_number(i) == k)
    b.pad(Event(kind, index=i, value=p))
    return i


def schlag(b, k, p=900):
    druck(b, k, p)
    druck(b, k, p - 100, "pad_aftertouch")     # the peak is decided


def los(b, k):
    druck(b, k, 0, "pad_up")


V = B.geschwindigkeit(900)


# -- layouts ----------------------------------------------------------------------------------------------------------
def test_kit_layout_spreads_the_drum_map_over_the_pads():
    n = Netz(eintrag("frei", 2), [info("kit", ["kit", "tracks", "levels"], drums=DRUMS, ton=36), info()])
    b = box(n)
    schlag(b, 3)
    los(b, 3)
    schlag(b, 16)                                  # beyond the map: dead
    los(b, 16)
    assert n.noten == [(1, 38, V), (1, 38, 0)]


def test_pad_mode_cycles_the_layouts_of_the_selected_track_and_the_track_layout_holds_for_the_place():
    n = Netz(eintrag("frei", 2), [info("kit", ["kit", "tracks", "levels"], drums=DRUMS, ton=36), info("keys", ["keys", "tracks", "levels"])])
    b = box(n)
    e = n.s["stand"]["1"]
    b._sicht()                                     # the box learns its place from the first read, as every key and frame does
    assert b.layout(n.s, e) == "kit"
    taste(b, "pad_mode")
    taste(b, "pad_mode", False)
    assert b.layout(n.s, e) == "tracks"
    b.gewaehlt = 2
    assert b.layout(n.s, e) == "tracks", "the track layout was picked: selecting another track keeps it"
    taste(b, "pad_mode")
    assert b.layout(n.s, e) == "levels"
    taste(b, "pad_mode")
    assert b.layout(n.s, e) == "keys"
    b.gewaehlt = 1
    assert b.layout(n.s, e) == "kit"


def test_pad_mode_from_step_returns_to_the_pads_without_cycling():
    n = Netz(eintrag("frei", 1), [info("kit", ["kit", "tracks"], drums=DRUMS)])
    b = box(n)
    taste(b, "step")
    taste(b, "pad_mode")
    assert b.modus == "pad" and b.layout(b._sicht(), n.s["stand"]["1"]) == "kit"


def test_without_an_answer_the_pads_are_the_tracks_as_before():
    n = Netz(eintrag("takt16", 16))
    b = box(n)
    schlag(b, 5)
    assert n.noten == [(5, 60, V)]


def test_keys_layout_plays_the_scale_of_the_key_with_octave_keys():
    n = Netz(eintrag("lowline", 1), [info("keys", ["keys", "tracks", "levels"], bass=True, ton=36)])
    b = box(n)
    schlag(b, 1)
    los(b, 1)
    schlag(b, 3)
    los(b, 3)
    schlag(b, 8)
    los(b, 8)
    assert [t for _, t, v in n.noten if v] == [36, 39, 48], "C minor: root, minor third, octave"
    assert taste(b, "step_right") is True
    schlag(b, 1)
    los(b, 1)
    assert n.noten[-2] == (1, 48, V)


def test_keys_follow_the_harmony_lane_then_the_project_key():
    antwort = {"scales": SCALES, "names": NAMES, "key": {"grundton": 2, "skala": "major"}}
    assert P.key_of(antwort, {"tonart": "A minor"}) == (9, SCALES["minor"], "A minor")
    assert P.key_of(antwort, {"tonart": None}) == (2, SCALES["major"], "D major")
    assert P.key_of({}, None) == P.DEFAULT_KEY
    assert P.scale_tone(0, (9, SCALES["minor"], ""), True, 0) == 33, "a root above F# lies below the bass note"


def test_chords_layout_plays_triads_of_the_key_and_releases_them():
    n = Netz(eintrag("frei", 1), [info("keys", ["keys", "chords", "tracks"], voices=8)])
    b = box(n)
    taste(b, "pad_mode")
    schlag(b, 1)
    assert n.noten == [(1, 60, V), (1, 63, V), (1, 67, V)]
    schlag(b, 3)                                   # shares 63 and 67 with pad 1
    n.noten.clear()
    los(b, 1)
    assert n.noten == [(1, 60, 0)], "pitches another pad holds go on"
    los(b, 3)
    assert sorted(t for _, t, v in n.noten[1:]) == [63, 67, 70]


def test_slices_layout_and_reverse_with_shift():
    n = Netz(eintrag("takt16", 2), [info("slices", ["slices", "tracks", "levels"], slices=20), info()])
    b = box(n)
    schlag(b, 4)
    los(b, 4)
    assert n.noten[0] == (1, 3, V)
    taste(b, "shift")
    schlag(b, 4)
    los(b, 4)
    taste(b, "shift", False)
    assert n.noten[2] == (1, 67, V)
    assert taste(b, "step_right") is True
    schlag(b, 4)
    assert n.noten[-1] == (1, 19, V)
    los(b, 4)
    schlag(b, 5)                                   # slice 21 does not exist
    assert n.noten[-1][2] == 0


def test_sixteen_levels_plays_one_sound_at_the_velocity_of_the_pad():
    n = Netz(eintrag("frei", 1), [info("kit", ["kit", "tracks", "levels"], drums=DRUMS, ton=36)])
    b = box(n)
    schlag(b, 3)                                   # the snare was played last
    los(b, 3)
    taste(b, "pad_mode")                           # tracks
    taste(b, "pad_mode")                           # levels
    n.noten.clear()
    druck(b, 16, 300)
    druck(b, 1, 3000)
    assert n.noten == [(1, 38, 127), (1, 38, 8)], "at once, and the velocity is the pad, not the pressure; same pitch"


def test_step_mode_on_a_drum_graph_writes_the_drum_hit_last():
    n = Netz(eintrag("frei", 1), [info("kit", ["kit", "tracks"], drums=DRUMS, ton=36)])
    b = box(n)
    schlag(b, 3)                                   # the snare
    los(b, 3)
    taste(b, "step")
    b.pad(Event("pad_down", index=0, value=900))
    b.pad(Event("pad_up", index=0, value=0))
    assert n.posts == [("/maschine/schritt", {"platz": 1, "spur": 1, "slot": 1, "schritt": 1, "ton": 38})]


def test_step_toggle_falls_back_to_a_note_diff_while_the_server_has_no_ton():
    import io
    import urllib.error

    n = Netz(eintrag("frei", 1), [info("kit", ["kit"], drums=DRUMS, ton=36)],
             projekt={"spuren": [{"id": "s1", "mzellen": [{"noten": [{"id": "a", "beat": 0.0, "ton": 36}, {"id": "b", "beat": 0.0, "ton": 38}]}]}]})

    def post(pfad, body, timeout=None):
        n.posts.append((pfad, body))
        if pfad == "/maschine/schritt":
            raise urllib.error.HTTPError(pfad, 400, "bad", {}, io.BytesIO(b'{"fehler": "argument_unbekannt"}'))

    n.post = post
    b = box(n)
    taste(b, "step")
    b.pad(Event("pad_down", index=0, value=900))
    b.pad(Event("pad_up", index=0, value=0))
    b.pad(Event("pad_down", index=1, value=900))
    assert n.posts[1] == ("/maschine/noten", {"platz": 1, "spur": 1, "slot": 1, "label": "Toggle step", "weg": ["a"]})
    assert n.posts[3] == ("/maschine/noten", {"platz": 1, "spur": 1, "slot": 1, "label": "Toggle step",
                                             "dazu": [{"beat": 0.25, "ton": 36, "vel": 100, "laenge": 0.25}]})


# -- NOTE REPEAT ------------------------------------------------------------------------------------------------------
def test_note_repeat_sends_rolls_takes_the_pressure_and_ends_with_the_pad():
    n = Netz(eintrag("takt16", 16))
    b = box(n)
    assert taste(b, "note_repeat") is True
    schlag(b, 3)
    assert n.noten == [(3, 60, V, 0.25)]
    b.jetzt += 0.1
    druck(b, 3, 3000, "pad_aftertouch")
    assert n.noten[-1] == (3, 60, B.geschwindigkeit(3000), 0.25)
    b.jetzt += 0.01
    druck(b, 3, 1000, "pad_aftertouch")
    assert len(n.noten) == 2, "not more often than every 50 ms"
    b.tick(b.jetzt + 0.45)
    assert n.noten[-1][3] == 0.25 and len(n.noten) == 3, "a held roll is said again"
    los(b, 3)
    assert n.noten[-1] == (3, 60, 0, 0)


def test_the_keys_above_the_displays_pick_the_rate_while_note_repeat_is_held():
    n = Netz(eintrag("takt16", 16))
    b = box(n)
    taste(b, "note_repeat")
    schlag(b, 1)
    assert taste(b, "top_6") is True
    assert n.noten[-1] == (1, 60, V, 0.125)
    leds = b.knopf_leds()
    assert leds["top_6"] == B.HELL and leds["top_1"] == B.SCHWACH and leds["note_repeat"] == B.HELL
    taste(b, "note_repeat", False)
    assert n.noten[-1] == (1, 60, 0, 0)
    n.noten.clear()
    los(b, 1)
    assert n.noten == []
    taste(b, "note_repeat")
    schlag(b, 1)
    assert n.noten == [(1, 60, V, 0.125)], "the rate is remembered"


def test_note_repeat_pressed_while_a_pad_is_held_turns_the_note_into_a_roll():
    n = Netz(eintrag("takt16", 16))
    b = box(n)
    schlag(b, 2)
    taste(b, "note_repeat")
    assert n.noten == [(2, 60, V), (2, 60, 0), (2, 60, V, 0.25)]


# -- MUTE, SOLO -------------------------------------------------------------------------------------------------------
def test_mute_plus_pad_mutes_and_unmutes_the_track_without_sound():
    n = Netz(eintrag("takt16", 4, mute=(2,)))
    b = box(n)
    taste(b, "mute")
    schlag(b, 1)
    los(b, 1)
    schlag(b, 2)
    los(b, 2)
    assert n.noten == []
    assert n.posts == [("/maschine/kanal", {"platz": 1, "ziel": 1, "mute": True}), ("/maschine/kanal", {"platz": 1, "ziel": 2, "mute": False})]
    schlag(b, 1)                                   # again before the page shows it: back
    assert n.posts[-1][1] == {"platz": 1, "ziel": 1, "mute": False}


def test_solo_mutes_the_others_in_one_write_and_brings_the_old_mutes_back():
    n = Netz(eintrag("takt16", 4, mute=(4,)))
    b = box(n)
    taste(b, "solo")
    schlag(b, 2)
    los(b, 2)
    pfad, body = n.posts[-1]
    assert pfad == "/maschine/befehle" and len(n.posts) == 1
    assert {(c["spur_id"], c["mute"]) for c in body["befehle"]} == {("s1", True), ("s3", True)}
    schlag(b, 2)
    assert {(c["spur_id"], c["mute"]) for c in n.posts[-1][1]["befehle"]} == {("s1", False), ("s3", False)}, "track 4 stays muted"


# -- REC --------------------------------------------------------------------------------------------------------------
def test_rec_arms_the_whole_takt16_and_each_unit_of_an_rb338():
    n = Netz(eintrag("takt16", 16))
    b = box(n)
    assert taste(b, "rec") is True
    assert n.posts == [("/maschine/aufnahme", {"platz": 1, "spur": 1, "an": True, "alle": True})]
    assert b.transport_leds(n.s["stand"]["1"])["rec"] == B.HELL
    taste(b, "rec")
    assert n.posts[-1][1]["an"] is False
    n2 = Netz(eintrag("rb338", 2, aufnahme={"modus": "overdub"}))
    b2 = box(n2)
    taste(b2, "rec")
    assert [p[1] for p in n2.posts] == [{"platz": 1, "spur": 1, "an": False}, {"platz": 1, "spur": 2, "an": False}]


# -- ERASE ------------------------------------------------------------------------------------------------------------
def muster(notes):
    return {"spuren": [{"id": "s1", "mzellen": [{"noten": [{"id": i, "beat": b, "ton": t} for i, b, t in notes]}]},
                       {"id": "s2", "mzellen": [{"noten": [{"id": "x", "beat": 0.5, "ton": 60}]}]}]}


LAUF = {"muster": 1, "ab_beat": 8.0}


def test_erase_wipes_the_hits_of_the_held_pad_as_they_pass():
    n = Netz(eintrag("takt16", 2, lauf=LAUF), projekt=muster([("a", 0.0, 60), ("b", 1.0, 60), ("c", 2.0, 60)]), beat=8.9)
    b = box(n)
    taste(b, "erase")
    schlag(b, 1)
    assert n.noten == []
    b.tick(10.0)
    n.b = 9.1
    b.tick(10.1)
    los(b, 1)
    assert n.posts == [("/maschine/noten", {"platz": 1, "spur": 1, "slot": 1, "weg": ["b"], "label": "Erase (MK2)"})]


def test_erase_of_one_drum_leaves_the_other_pitches():
    n = Netz(eintrag("frei", 1, lauf=LAUF), [info("kit", ["kit"], drums=DRUMS)], projekt=muster([("k", 0.0, 36), ("s", 0.0, 38)]), beat=11.98)
    b = box(n)
    taste(b, "erase")
    schlag(b, 3)
    b.tick(10.0)                                   # the window reaches over the loop end to beat 0
    b.tick(10.5)
    assert [p[1]["weg"] for p in n.posts] == [["s"]]


def kicks(n=16):
    return muster([(f"k{i}", i / 4, 60) for i in range(n)])


def gewischt(netz):
    return sorted((i for p, body in netz.posts if p == "/maschine/noten" for i in body["weg"]), key=lambda i: int(i[1:]))


def test_erase_does_not_take_the_pattern_when_the_extrapolated_clock_steps_back():
    n = Netz(eintrag("takt16", 2, lauf=LAUF), projekt=kicks(), beat=9.0)
    b = box(n)
    taste(b, "erase")
    schlag(b, 1)
    # the bridge extrapolates the beat from the last clock event: the next event may pull it back a little
    for k, beat in enumerate((9.0, 9.05, 9.048, 9.1, 9.044, 9.15, 9.15, 9.149, 9.2)):
        n.b = beat
        b.tick(10.0 + k / 100)
    los(b, 1)
    assert gewischt(n) == ["k4", "k5"], "what lies at the playhead and just ahead of it (one beat into the loop, up to 1.26)"


def test_erase_clock_step_back_over_the_loop_end_wipes_no_more():
    n = Netz(eintrag("takt16", 2, lauf=LAUF), projekt=kicks(), beat=12.01)
    b = box(n)
    taste(b, "erase")
    schlag(b, 1)
    for k, beat in enumerate((12.01, 11.99, 12.02)):
        n.b = beat
        b.tick(10.0 + k / 100)
    los(b, 1)
    assert gewischt(n) == ["k0"]


def test_erase_follows_a_pattern_launched_again_while_the_pad_is_held():
    e = eintrag("takt16", 2, lauf=dict(LAUF))
    n = Netz(e, projekt=kicks(), beat=8.5)
    b = box(n)
    taste(b, "erase")
    schlag(b, 1)
    b.tick(10.0)                                   # half a beat in: k2
    e["spuren"][0]["lauf"] = {"muster": 1, "ab_beat": 12.0}
    n.b = 12.0
    b.tick(10.1)                                   # the new run starts at its first step
    los(b, 1)
    assert gewischt(n) == ["k0", "k2"]


def test_erase_while_stopped_wipes_nothing_and_says_why():
    n = Netz(eintrag("takt16", 2), projekt=muster([("a", 0.0, 60)]))
    b = box(n)
    taste(b, "erase")
    schlag(b, 1)
    b.tick(10.0)
    los(b, 1)
    assert n.posts == [] and "plays" in b.hands.said(10.0)


# -- SWING, TEMPO -----------------------------------------------------------------------------------------------------
def test_swing_on_the_wheel_writes_the_machine_swing():
    n = Netz(eintrag("takt16", 16, swing=56))
    b = box(n)
    assert b.rad(1) is False, "no target lit: the wheel does nothing"
    assert taste(b, "swing") is True
    assert b.rad(1) is True
    b.rad(1)
    b.tick(10.0)
    assert n.posts == [("/maschine/befehle", {"platz": 1, "label": "Swing (MK2)",
                                              "befehle": [{"befehl": "maschine_aendern", "platz": 1, "swing": 58}]})]
    for _ in range(40):
        b.rad(1)
    b.tick(10.5)
    assert n.posts[-1][1]["befehle"][0]["swing"] == 80
    taste(b, "swing")
    assert b.rad(1) is False


def test_tempo_goes_out_once_the_wheel_rests():
    n = Netz(eintrag("takt16", 16), bpm=145.0)
    b = box(n)
    taste(b, "tempo")
    b.rad(1)
    b.rad(1)
    b.tick(10.1)
    assert n.posts == []
    b.tick(10.4)
    assert n.posts == [("/tempo", {"bpm": 147.0})]
    taste(b, "shift")
    b.rad(-1)
    b.tick(11.0)
    assert n.posts[-1] == ("/tempo", {"bpm": 146.9})


def test_the_big_wheel_picks_the_rate_while_note_repeat_is_held():
    n = Netz(eintrag("takt16", 16, swing=56))
    b = box(n)
    taste(b, "swing")                              # lit, but NOTE REPEAT held comes first
    taste(b, "note_repeat")
    schlag(b, 1)
    n.noten.clear()
    assert b.rad(1) is True
    assert n.noten == [(1, 60, V, 0.1667)], "one detent to the right: the next faster rate, at once"
    assert b.rad(20) is True and n.noten[-1] == (1, 60, V, 0.0625), "it stops at 1/64"
    assert b.rad(1) is True and len(n.noten) == 2, "nothing to say at the end of the list"
    b.rad(-20)
    assert n.noten[-1] == (1, 60, V, 1.0)
    b.tick(10.0)
    assert n.posts == [], "the swing was not turned"
    taste(b, "note_repeat", False)
    b.rad(1)
    b.tick(10.5)
    assert n.posts[-1][1]["befehle"][0]["swing"] == 57, "released: the wheel is SWING again"


# -- nothing hangs ----------------------------------------------------------------------------------------------------
def klingt_noch(noten):
    """What the page server still sounds after these sends: (track, pitch) of held notes and of rolls. A plain off ends a roll of the note too."""
    noten_an, rolls = set(), set()
    for spur, ton, vel, *rep in noten:
        k = (spur, ton)
        if rep:
            rolls.add(k) if vel and rep[0] else rolls.discard(k)
        elif vel:
            noten_an.add(k)
        else:
            noten_an.discard(k)
            rolls.discard(k)
    return noten_an | rolls


def test_note_repeat_over_two_pads_of_one_pitch_leaves_nothing_sounding():
    n = Netz(eintrag("frei", 1), [info("kit", ["levels", "tracks"], drums=DRUMS, ton=36)])
    n.s["pads"][1]["spuren"][0]["auto"] = "levels"
    b = box(n)
    druck(b, 1, 900)
    druck(b, 16, 900)                              # 16 LEVELS: the same pitch on both
    taste(b, "note_repeat")
    los(b, 1)
    los(b, 16)
    taste(b, "note_repeat", False)
    assert klingt_noch(n.noten) == set()


def test_note_repeat_over_two_chords_with_common_notes_leaves_nothing_sounding():
    n = Netz(eintrag("frei", 1), [info("chords", ["chords", "tracks"], voices=8)])
    b = box(n)
    schlag(b, 1)
    schlag(b, 3)
    taste(b, "note_repeat")
    assert {t for _, t in klingt_noch(n.noten)} == {60, 63, 67, 70}, "all of both chords roll"
    taste(b, "note_repeat", False)
    assert klingt_noch(n.noten) == set()


def test_no_sequence_of_pads_and_keys_leaves_a_note_sounding():
    import random

    for seed in range(600):
        r = random.Random(seed)
        n = Netz(eintrag("frei", 1), [info("kit", ["kit", "tracks", "levels", "keys", "chords"], drums=DRUMS, ton=36, voices=8)])
        b = box(n)
        unten = set()
        for _ in range(30):
            b.jetzt += 0.06
            tun = r.choice(("down", "down", "touch", "up", "repeat", "repeat_off", "rate", "wheel", "mode", "tick"))
            k = r.choice((1, 2, 3, 8, 16))
            if tun == "down" and k not in unten:
                unten.add(k)
                druck(b, k, r.choice((300, 900, 2500)))
            elif tun == "touch" and k in unten:
                druck(b, k, r.choice((250, 900, 3300)), "pad_aftertouch")
            elif tun == "up" and k in unten:
                unten.discard(k)
                los(b, k)
            elif tun in ("repeat", "repeat_off"):
                taste(b, "note_repeat", tun == "repeat")
            elif tun == "rate":
                taste(b, f"top_{r.randint(1, 8)}")
            elif tun == "wheel":
                b.rad(r.choice((-2, -1, 1, 2)))
            elif tun == "mode":
                taste(b, "pad_mode")
            elif tun == "tick":
                b.tick(b.jetzt)
        for k in unten:
            los(b, k)
        taste(b, "note_repeat", False)
        assert klingt_noch(n.noten) == set() and not b.klingt, f"seed {seed}"


def test_closing_the_box_ends_every_note_and_roll():
    n = Netz(eintrag("takt16", 16))
    b = box(n)
    schlag(b, 1)
    taste(b, "note_repeat")
    schlag(b, 2)
    n.noten.clear()
    b.schliessen()
    assert sorted(n.noten) == [(1, 60, 0, 0), (2, 60, 0, 0)]


def test_closing_the_box_ends_the_solo_and_brings_the_mutes_from_before_back():
    n = Netz(eintrag("takt16", 4, mute=(4,)))
    b = box(n)
    taste(b, "solo")
    schlag(b, 2)
    los(b, 2)
    n.posts.clear()
    b.schliessen()                                 # unplugged, stopped or restarted
    assert [p for p, _ in n.posts] == ["/maschine/befehle"]
    assert {(c["spur_id"], c["mute"]) for c in n.posts[0][1]["befehle"]} == {("s1", False), ("s3", False)}, "track 4 stays muted"


def test_closing_the_box_without_a_solo_writes_no_mutes():
    n = Netz(eintrag("takt16", 4, mute=(4,)))
    b = box(n)
    taste(b, "solo")
    schlag(b, 2)
    schlag(b, 2)                                   # off again
    los(b, 2)
    n.posts.clear()
    b.schliessen()
    assert n.posts == []


def soloed_box(mute=(4,)):
    """SOLO + pad 2 on a four-track machine of the project "a" with track 4 muted, and the page's state after that write."""
    n = Netz(eintrag("takt16", 4, mute=mute))
    n.s["slug"] = "a"
    b = box(n)
    taste(b, "solo")
    schlag(b, 2)
    los(b, 2)
    taste(b, "solo", False)
    n.s["stand"]["1"] = eintrag("takt16", 4, mute=(1, 3, 4))
    b.jetzt = 20.0                                 # the server's state counts again
    n.posts.clear()
    return n, b


def other_machine(mute):
    """Another box loaded onto the same place: a new group with new tracks."""
    e = eintrag("takt16", 4, mute=mute)
    e["gruppe_id"] = "g9"
    for k, s in enumerate(e["spuren"], 1):
        s["spur_id"] = f"t{k}"
    return e


def solo_shown(b):
    return b.knopf_leds()["solo"] == B.HELL, b.bild_sicht()["solo"]


def test_another_project_does_not_get_the_solo_of_the_one_before():
    n, b = soloed_box()
    n.s["slug"], n.s["stand"]["1"] = "b", eintrag("takt16", 4, mute=(1,))   # the same track ids in another project
    assert solo_shown(b) == (False, set())
    b.schliessen()                                 # unplugged, stopped or restarted
    assert n.posts == []


def test_another_box_on_the_place_starts_without_a_solo_and_keeps_its_own_mutes():
    n, b = soloed_box()
    n.s["stand"]["1"] = other_machine(mute=(1,))
    assert solo_shown(b) == (False, set())
    taste(b, "solo")
    schlag(b, 3)
    los(b, 3)
    assert {(c["spur_id"], c["mute"]) for c in n.posts[-1][1]["befehle"]} == {("t2", True), ("t4", True)}, "t1 was muted already"
    n.s["stand"]["1"] = other_machine(mute=(1, 2, 4))
    b.jetzt = 30.0
    schlag(b, 3)                                   # off again: the mutes of THIS machine come back
    assert {(c["spur_id"], c["mute"]) for c in n.posts[-1][1]["befehle"]} == {("t2", False), ("t4", False)}


def test_another_box_on_the_place_gets_nothing_written_when_the_bridge_lets_go():
    n, b = soloed_box()
    n.s["stand"]["1"] = other_machine(mute=(1, 3))
    b.schliessen()
    assert n.posts == []


def test_the_solo_is_still_there_back_in_its_project():
    n, b = soloed_box()
    a = n.s["stand"]["1"]
    n.s["slug"], n.s["stand"]["1"] = "b", eintrag("takt16", 4)
    assert solo_shown(b) == (False, set())
    n.s["slug"], n.s["stand"]["1"] = "a", a
    assert solo_shown(b) == (True, {2})
    b.schliessen()
    assert {(c["spur_id"], c["mute"]) for c in n.posts[-1][1]["befehle"]} == {("s1", False), ("s3", False)}


def test_a_removed_track_does_not_move_the_solo_to_its_neighbour():
    n, b = soloed_box()
    del n.s["stand"]["1"]["spuren"][0]             # s2 is now the first track, s4 the third
    n.s["stand"]["1"]["kanal"] = {"1": {"mute": False}, "2": {"mute": True}, "3": {"mute": True}}
    assert solo_shown(b) == (True, {1})
    b.schliessen()
    assert {(c["spur_id"], c["mute"]) for c in n.posts[-1][1]["befehle"]} == {("s3", False)}, "s4 stays muted"


def test_a_solo_whose_track_was_removed_still_gives_the_mutes_back():
    n, b = soloed_box()
    del n.s["stand"]["1"]["spuren"][1]             # s2, the soloed one
    n.s["stand"]["1"]["kanal"] = {"1": {"mute": True}, "2": {"mute": True}, "3": {"mute": True}}
    b.schliessen()
    assert {(c["spur_id"], c["mute"]) for c in n.posts[-1][1]["befehle"]} == {("s1", False), ("s3", False)}, "s4 stays muted"


def test_a_pad_down_again_without_a_release_ends_the_old_note():
    n = Netz(eintrag("takt16", 16))
    b = box(n)
    schlag(b, 1)
    druck(b, 1, 900)
    assert n.noten == [(1, 60, V), (1, 60, 0)]


# -- lights and displays ----------------------------------------------------------------------------------------------
def test_keys_lights_the_roots_and_a_dead_pad_stays_dark():
    n = Netz(eintrag("frei", 1), [info("keys", ["keys", "tracks"])])
    b = box(n)
    f = b.rahmen()
    farbe = {P.pad_number(i): tuple(f[1 + 3 * i:4 + 3 * i]) for i in range(16)}
    assert farbe[1] == farbe[8] == farbe[15] != farbe[2]
    n2 = Netz(eintrag("frei", 1), [info("kit", ["kit"], drums=DRUMS)])
    f = box(n2).rahmen()
    farbe = {P.pad_number(i): tuple(f[1 + 3 * i:4 + 3 * i]) for i in range(16)}
    assert farbe[16] == (0, 0, 0) and farbe[1] != (0, 0, 0)


def test_mute_lights_show_muted_tracks_red():
    n = Netz(eintrag("takt16", 2, mute=(2,)))
    b = box(n)
    taste(b, "mute")
    f = b.rahmen()
    farbe = {P.pad_number(i): tuple(f[1 + 3 * i:4 + 3 * i]) for i in range(16)}
    assert farbe[2] == (30, 0, 0) and farbe[1][1] > 0 and farbe[3] == (0, 0, 0)


def test_a_refusal_of_the_page_server_stands_in_whole_words(monkeypatch):
    import io
    import json
    import urllib.error

    texts = []
    orig = G.ImageDraw.ImageDraw.text
    monkeypatch.setattr(G.ImageDraw.ImageDraw, "text", lambda self, xy, t, *a, **k: (texts.append((xy, t, self)), orig(self, xy, t, *a, **k))[1])
    grund = "LOOP and PRE need a pattern that is playing on this unit (launch a cell first)"
    n = Netz(eintrag("takt16", 16))

    def post(pfad, body, timeout=None):
        raise urllib.error.HTTPError(pfad, 409, "no", {}, io.BytesIO(json.dumps({"fehler": "kein_muster_laeuft", "text": grund}).encode()))

    n.post = post
    b = box(n)
    taste(b, "rec")
    links, _ = G.bilder(b.bild_sicht())
    d = G.ImageDraw.Draw(links)
    links_zeichnet = texts[0][2]                   # the left head is drawn first
    zeilen = [t for xy, t, self in texts if self is links_zeichnet and xy[0] == 2]
    assert " ".join(zeilen) == f"REC: {grund}", zeilen
    assert all(d.textlength(t, font=G._mk2().F_KLEIN) <= 254 for t in zeilen)
    texts.clear()
    b.hands.say("x: " + "a very long reason " * 30, b.jetzt)
    G.bilder(b.bild_sicht())
    assert any(t.endswith("...") for _, t, _ in texts), "what does not fit in three lines is cut, not squeezed"


def test_the_displays_name_the_layout_the_rates_and_the_wheel(monkeypatch):
    texts = []
    orig = G.ImageDraw.ImageDraw.text
    monkeypatch.setattr(G.ImageDraw.ImageDraw, "text", lambda self, xy, t, *a, **k: (texts.append(t), orig(self, xy, t, *a, **k))[1])
    n = Netz(eintrag("frei", 1), [info("kit", ["kit", "tracks"], drums=DRUMS)])
    b = box(n)
    G.bilder(b.bild_sicht())
    assert any("KIT" in t for t in texts) and "Kick" in texts
    texts.clear()
    taste(b, "note_repeat")
    G.bilder(b.bild_sicht())
    assert "1/16" in texts and "1/32T" in texts
    taste(b, "note_repeat", False)
    texts.clear()
    taste(b, "swing")
    G.bilder(b.bild_sicht())
    assert "SWING 50 %" in texts
    texts.clear()
    taste(b, "erase")
    G.bilder(b.bild_sicht())
    assert any(t.startswith("ERASE") for t in texts)
