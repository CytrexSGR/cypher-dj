# Soft takeover of the S8 mixer controls, the silent start of the bridge, and the screens: a pattern over several lines and a device
# that went away. No device, no network. All of it was found on 2026-12-22 in a live session.
import errno
import math
import sys
import threading
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import s8_deckkeys  # noqa: E402
import s8_map as K  # noqa: E402
import s8_takeover as U  # noqa: E402
from test_s8_loopdeck_analog import Pult, roh  # noqa: E402

FADER = U.reihe(K.MIX["a"], 7)[2]   # the law of a channel fader


@pytest.fixture
def uhr(monkeypatch):
    t = [100.0]
    monkeypatch.setattr("time.monotonic", lambda: t[0])
    return t


@pytest.fixture
def pult(uhr):
    p = Pult()
    p.regler = {}
    p.b.stand.update(lage={"regler": p.regler}, zeit=uhr[0])

    def melde(dt=0.01, **v7):
        uhr[0] += dt
        p.b.stand["zeit"] = uhr[0]
        p.b.midi.clear()
        p.melde(**v7)
        return [tuple(m) for m in p.b.midi]
    p.zug = melde
    return p


def cc(kanal, nr, v):
    return (0xB0 | (kanal - 1), nr, v)


def test_a_start_sends_no_position(pult):
    """Measured: a restart of the bridge put +13, +18 and +21 dB of gain on B, C and D."""
    alle = {name: 100 for name, *_ in K.analog()}
    assert pult.zug(**alle) == []
    assert pult.zug(**alle) == []


def test_gain_waits_until_it_meets_the_held_value(pult):
    pult.zug(mixer_gain_c=112)
    assert pult.zug(mixer_gain_c=110) == []                       # +18 dB in the hand, 0 dB in the studio
    assert pult.zug(mixer_gain_c=80) == []
    assert pult.zug(mixer_gain_c=64) == [cc(11, 1, 64)]           # reached the middle
    assert pult.zug(mixer_gain_c=70) == [cc(11, 1, 70)]           # follows from here


def test_an_open_fader_does_not_open_a_closed_channel(pult):
    pult.zug(mixer_fader_c=90)
    assert pult.zug(mixer_fader_c=95) == []
    assert pult.zug(mixer_fader_c=30) == []
    assert pult.zug(mixer_fader_c=0) == [cc(11, 7, 0)]
    assert pult.zug(mixer_fader_c=20) == [cc(11, 7, 20)]


def test_a_move_by_cypher_loses_the_pickup(pult):
    pult.zug(mixer_fader_a=0)
    assert pult.zug(mixer_fader_a=60) == [cc(9, 7, 60)]
    pult.regler["deck/1/fader"] = -200.0                          # Cypher closed the channel, the hand is off the fader
    assert pult.zug(dt=1.0, mixer_fader_a=62) == []
    pult.regler["deck/1/fader"] = 0.0
    assert pult.zug(dt=1.0, mixer_fader_a=100) == []
    assert pult.zug(mixer_fader_a=127) == [cc(9, 7, 127)]


def test_a_moving_hand_is_not_cut_off_by_an_old_reading(pult):
    pult.zug(mixer_fader_a=0)
    for v in range(4, 124, 4):                                    # /lage still says closed
        assert pult.zug(mixer_fader_a=v) == [cc(9, 7, v)]


def test_a_control_that_already_stands_on_the_value_follows_at_once(pult):
    pult.zug(mixer_eq_low_b=64, crossfader=64)
    assert pult.zug(mixer_eq_low_b=70, crossfader=64) == [cc(10, 4, K.zu_7bit(int(70 / 127 * K.ANALOG_MAX), "eq"))]
    assert pult.zug(mixer_eq_low_b=70, crossfader=70) == [cc(15, 8, 70)]


def test_without_a_page_server_a_moved_control_still_works(pult, uhr):
    pult.zug(mixer_gain_a=100)
    uhr[0] += 10
    pult.b.midi.clear()
    pult.melde(mixer_gain_a=90)
    assert [tuple(m) for m in pult.b.midi] == [cc(9, 1, 90)]


def test_effect_dials_are_silent_at_the_start_and_send_when_moved(pult):
    assert pult.zug(right_fx_dial_4=50) == []
    assert pult.zug(right_fx_dial_4=55) == [cc(14, 23, 55)]


@pytest.mark.parametrize("kanal,cc_nr", [(k, c) for k in K.MIX.values() for c in (1, 2, 3, 4, 5, 7)] + [(K.GLOBAL, 8)])
def test_every_law_and_row_matches_the_mapping_of_the_core(kanal, cc_nr):
    import json
    karte = json.loads((Path(__file__).resolve().parents[2] / "config/controller/pult.json").read_text())["eintraege"]
    ziel = next(e for e in karte if e["nachricht"] == {"typ": "cc", "kanal": kanal, "nr": cc_nr})
    pfad, _, gesetz = U.reihe(kanal, cc_nr)
    assert pfad == ziel["ziel"]
    kurve = ziel.get("kurve") or {}
    if kurve.get("typ") == "fader_db":   # the core's own fader curve (signalbox controls.cpp, aus_x), not the loop player's
        assert gesetz(0) == pytest.approx(kurve["min"])
        for v in range(1, 128):
            assert gesetz(v) == pytest.approx(kurve["max"] + 20 * math.log10(v / 127)), v
    elif "min" in kurve:
        for v in range(128):
            assert gesetz(v) == pytest.approx(kurve["min"] + (kurve["max"] - kurve["min"]) * v / 127), v


# -- the pickup at the core: position first, then values --------------------------------------------------------------
# The core scales a move from the position it last heard of. Measured on 2026-12-22 with the core's own hand path: a control that
# only held back and then sent jumped at the pickup (GAIN 6.7 dB, EQ 4.5 dB, filter 14 %, fader 3 dB, +9 dB trim became +14.95).

TAKEOVER = [(name, kanal, nr, art) for name, _, kanal, nr, art in K.analog() if U.reihe(kanal, nr)]


def told(pult):
    """The positions told at a pickup; the deck rows the first report after a claim tells are not in it."""
    mixer = {U.reihe(kanal, nr)[0] for _, kanal, nr, _ in TAKEOVER}
    return [c[1][0] for c in pult.b.deck.calls if c[0] == "stellung" and c[1][0][0][0] in mixer]


def sent(pult):
    return [tuple(m) for m in pult.b.midi]


def test_every_mixer_control_of_a_to_d_and_the_crossfader_is_in_the_takeover():
    assert sorted(U.reihe(k, c)[0] for _, k, c, _ in TAKEOVER) == sorted(
        [f"{strip}/{row}" for strip in s8_deckkeys.MIXER_STRIPS.values()
         for row in ("trim", "eq/hoch", "eq/mitte", "eq/tief", "filter", "fader")] + ["xfader"])


@pytest.mark.parametrize("name, kanal, nr, art", TAKEOVER)
def test_the_core_hears_the_position_of_the_held_value_before_it_gets_any_value(pult, name, kanal, nr, art):
    path, _, law = U.reihe(kanal, nr)
    pult.regler[path] = law(70)
    pult.b.deck.unanswered = []
    pult.zug(**{name: 40})
    assert pult.zug(**{name: 100}) == []                          # met the value: nothing over MIDI yet
    assert told(pult) == [[(path, 70)]]
    assert pult.zug(**{name: 101}) == []                          # still on its way to the core
    pult.b.midi.clear()
    pult.b.deck.answer()
    assert sent(pult) == [cc(kanal, nr, K.zu_7bit(roh(101), art))]
    assert told(pult) == [[(path, 70)]]


def test_a_hand_that_stopped_is_still_sent_once_the_position_arrived(pult):
    """A fader slammed shut: no further report comes, the channel has to close all the same."""
    pult.regler["deck/1/fader"] = 0.0
    pult.b.deck.unanswered = []
    pult.zug(mixer_fader_a=100)
    assert pult.zug(mixer_fader_a=127) == []
    assert pult.zug(mixer_fader_a=0) == []
    pult.b.midi.clear()
    pult.b.deck.answer()
    assert sent(pult) == [cc(9, 7, 0)]


def test_a_position_that_arrives_after_a_replug_sends_nothing(pult):
    pult.b.deck.unanswered = []
    pult.zug(mixer_fader_a=10)
    pult.zug(mixer_fader_a=0)
    pult.b.uebernahme.neu()
    pult.b.midi.clear()
    pult.b.deck.answer()
    assert sent(pult) == []


def test_a_page_server_that_never_takes_the_position_holds_the_control_back_instead_of_jumping(pult, uhr):
    """Measured: after 3 s the control sent without the position and 9.00 dB became 17.81."""
    pult.b.deck.unanswered = []
    pult.zug(mixer_fader_a=10)
    assert pult.zug(mixer_fader_a=0) == []
    assert pult.zug(dt=U.ALT_S + 1.0, mixer_fader_a=8) == []
    assert pult.zug(mixer_fader_a=0) == []                        # met it again: told again, still nothing without an answer
    assert told(pult) == [[("deck/1/fader", 0)]] * 2


def test_a_position_that_is_answered_late_sends_nothing_by_itself(pult, uhr):
    """Measured: the page server came back after 20 s and GAIN went from -18.00 to +7.59 dB with nobody touching the S8."""
    pult.b.deck.unanswered = []
    pult.regler["deck/1/trim"] = U.reihe(9, 1)[2](64)
    pult.zug(mixer_gain_a=40)
    assert pult.zug(mixer_gain_a=64) == []
    pult.b.midi.clear()
    uhr[0] += 20
    pult.b.stand["zeit"] = uhr[0]
    pult.b.deck.answer()
    assert sent(pult) == []
    assert pult.zug(mixer_gain_a=65) == []                        # picks up anew, position first
    assert told(pult)[-1] == [("deck/1/trim", 64)]
    pult.b.deck.answer()
    assert sent(pult) == [cc(9, 1, 65)]


@pytest.mark.parametrize("delay", [0.02, 0.3])
def test_a_value_set_while_the_position_was_on_its_way_is_not_overwritten(pult, uhr, delay):
    """Measured: the studio set -12 dB while the position travelled, the hand rested, and the answer sent +3.19 dB."""
    pult.b.deck.unanswered = []
    pult.zug(mixer_gain_a=40)
    assert pult.zug(mixer_gain_a=64) == []
    pult.regler["deck/1/trim"] = -12.0
    pult.b.midi.clear()
    uhr[0] += delay
    pult.b.stand["zeit"] = uhr[0]
    pult.b.deck.answer()
    assert sent(pult) == []


@pytest.mark.parametrize("on, goes_out", [(64 + U.NEAR, True), (64 + U.NEAR + 1, False), (100, False)])
def test_a_slow_answer_follows_only_a_hand_that_is_still_at_the_value(pult, uhr, on, goes_out):
    """Measured: GAIN jumped by the way the hand had travelled while the page server took its time (0.3 s: 6.75 dB)."""
    pult.b.deck.unanswered = []
    pult.regler["deck/1/trim"] = U.reihe(9, 1)[2](64)
    pult.zug(mixer_gain_a=40)
    assert pult.zug(mixer_gain_a=64) == []
    assert pult.zug(dt=0.2, mixer_gain_a=on) == []
    pult.b.midi.clear()
    pult.b.deck.answer()
    assert sent(pult) == ([cc(9, 1, on)] if goes_out else [])


@pytest.mark.parametrize("target", [0, 30, 64])
def test_a_value_set_to_a_place_the_hand_has_passed_holds_the_control_back(pult, target):
    """Measured: GAIN turned to +22 dB, set to 0 dB elsewhere, the hand goes on: 9.60 became 14.40 dB per knob step."""
    path, _, law = U.reihe(9, 1)
    pult.zug(mixer_gain_a=0)
    for v in (10, 20, 30, 40, 50, 64, 80, 100, 122):
        pult.zug(mixer_gain_a=v)
        pult.regler[path] = law(v)                                # the studio follows the hand
    pult.zug(mixer_gain_a=123)
    pult.regler[path] = law(target)                               # set elsewhere, to where the hand came along
    assert pult.zug(mixer_gain_a=124) == []
    assert pult.zug(mixer_gain_a=127) == []


class Events:
    """Stands in for the event stream of the page server: the rows /e/regler reported since a time."""

    def __init__(self):
        self.rows = {}   # path -> (value, time)

    def rows_since(self, t):
        return {p: v for p, (v, seen) in self.rows.items() if seen >= t}


def test_an_event_of_the_core_is_heard_before_the_next_look_at_lage(pult, uhr):
    """Measured: /lage is read every 250 ms; a value set under a resting hand that moves 30 ms later jumped 4.8 dB."""
    pult.b.stand["studio"] = events = Events()
    path, _, law = U.reihe(9, 1)
    pult.zug(mixer_gain_a=110)
    pult.regler[path] = law(122)
    assert pult.zug(mixer_gain_a=122) == [cc(9, 1, 122)]
    pult.b.stand["lage_ab"] = uhr[0]                              # /lage was asked for here ...
    events.rows[path] = (0.0, uhr[0] + 0.005)                     # ... and the value set just after
    uhr[0] += 0.03
    pult.b.midi.clear()
    pult.melde(mixer_gain_a=125)
    assert sent(pult) == []


def test_an_event_older_than_the_look_at_lage_does_not_count(pult, uhr):
    pult.b.stand["studio"] = events = Events()
    path, _, law = U.reihe(9, 1)
    events.rows[path] = (law(100), uhr[0] - 1.0)
    pult.b.stand["lage_ab"] = uhr[0]
    pult.zug(mixer_gain_a=40)
    assert pult.zug(mixer_gain_a=64) == [cc(9, 1, 64)]            # /lage says 0 dB and is the newer word


def test_the_screen_stand_keeps_the_rows_of_the_events():
    import s8_display as A
    s = A.Stand.__new__(A.Stand)
    now = [5.0]
    s.lock, s.rows, s.stems, s.jetzt = threading.Lock(), {}, None, lambda: now[0]
    s.take({"a": "/e/regler", "f": {"pfad": "deck/1/trim", "wert": -6.0}})
    now[0] = 6.0
    s.take({"a": "/e/regler", "f": {"pfad": "xfader", "wert": 0.5}})
    assert s.rows_since(5.0) == {"deck/1/trim": -6.0, "xfader": 0.5}
    assert s.rows_since(5.5) == {"xfader": 0.5}


def test_the_studio_moving_the_value_under_a_moving_hand_holds_the_control_back(pult):
    pult.zug(mixer_fader_a=0)
    assert pult.zug(mixer_fader_a=60) == [cc(9, 7, 60)]           # closed fader: picked up at the bottom
    pult.regler["deck/1/fader"] = FADER(110)                      # Cypher or a load, while the hand moves on
    assert pult.zug(mixer_fader_a=62) == []
    assert pult.zug(mixer_fader_a=90) == []
    before = len(told(pult))
    assert pult.zug(mixer_fader_a=115) == [cc(9, 7, 115)]         # met it again
    assert told(pult)[before:] == [[("deck/1/fader", 110)]]


def test_a_reading_that_catches_up_with_the_hand_is_no_move_by_the_studio(pult):
    pult.zug(mixer_fader_a=0)
    for v in (20, 40, 60, 80, 100):
        assert pult.zug(mixer_fader_a=v) == [cc(9, 7, v)]
    pult.regler["deck/1/fader"] = FADER(20)                       # /lage lags: it shows where the hand was
    assert pult.zug(mixer_fader_a=110) == [cc(9, 7, 110)]
    pult.regler["deck/1/fader"] = FADER(80)
    assert pult.zug(mixer_fader_a=120) == [cc(9, 7, 120)]


# -- screens ----------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("place", [1, 3, 4, 5, 8])
def test_a_text_over_several_lines_is_drawn(place):
    """Measured: Pillow raised "can't measure length of multiline text" for every picture, and both screens stayed empty."""
    import s8_frame
    import s8_view as s8_sicht
    text = 'stack(\n  s("bd*4"),\n  s("hh*8")\n)'
    lage = {"decks": [{"deck": n, "titel": text, "material_id": "m"} for n in (1, 2, 3, 4)], "uhr": {}, "regler": {}}
    session = {"szenen": [{"name": text}], "container": [{"typ": t, "name": text} for t in
                                                        ("track", "track", "track", "strudel", "seq", "seq", "seq", "stems")]}

    class Stand:
        session_now = staticmethod(lambda: session)
        level = staticmethod(lambda channel: None)
        running = staticmethod(lambda n: False)
        hotcues = staticmethod(lambda nr: {})
        kopf = staticmethod(lambda nr: (None, None))
        has_stems = staticmethod(lambda nr: None)
        stem_values = staticmethod(lambda: None)
        open_orders = staticmethod(lambda: [])
        failed_order = staticmethod(lambda: None)
        finished_order = staticmethod(lambda: None)
        slip_on = staticmethod(lambda nr: False)
        projekt_beat = staticmethod(lambda bpm: None)
        envelope = staticmethod(lambda channel: None)
        group_muted = staticmethod(lambda nr: None)
        seq_platz =staticmethod(lambda nr: {"folgen": [{"name": text, "editierbar": True, "laenge_beats": 4, "zeilen": [
            {"art": "noten", "name": text, "zellen": "x", "teiler": 0.25}]}]})
    sicht = {1: s8_sicht.Side(1), 2: s8_sicht.Side(2)}
    sicht[1].show(place)
    for scenes in (False, True):
        sicht[1].scenes = scenes
        bild = s8_frame.frame(1, {"lage": lage, "ansicht": {1: "deck", 2: "deck"}, "sicht": sicht}, Stand())
        assert bild.std() > 0


@pytest.mark.parametrize("nummer,sofort", [(errno.ENODEV, True), (errno.ESHUTDOWN, True), (errno.ETIMEDOUT, False)])
def test_a_device_that_went_away_ends_the_screen_loop_at_once(monkeypatch, nummer, sofort):
    import s8_display as A
    monkeypatch.setattr(A, "holen", lambda *a, **k: {})
    stop, versuche = threading.Event(), []

    class Leitung:
        def bulk_out(self, *a, **k):
            versuche.append(1)
            if len(versuche) >= 3:
                stop.set()
            raise OSError(nummer, "x")

    class Stand:
        kopf = staticmethod(lambda nr: (None, None))
        hotcues = staticmethod(lambda nr: {})
    a = A.Anzeige.__new__(A.Anzeige)
    a.log, a.t, a.stand, a.alt, a.haenger, a.fehler = (lambda *x: None), Leitung(), Stand(), [None, None], 0, None
    if sofort:
        with pytest.raises(OSError):
            a.schleife(stop)
        assert len(versuche) == 1
    else:
        a.schleife(stop)
        assert len(versuche) >= 3


def test_the_screen_loop_says_when_it_asked_for_lage(monkeypatch, uhr):
    import s8_display as A
    stop, stand = threading.Event(), {}

    def holen(*a, **k):
        asked = uhr[0]
        uhr[0] += 0.2                                             # the answer takes its time
        stop.set()
        return {"asked": asked}

    class Stand:
        hotcues = staticmethod(lambda nr: {})
        session_now = staticmethod(lambda: None)

    monkeypatch.setattr(A, "holen", holen)
    a = A.Anzeige.__new__(A.Anzeige)
    a.log, a.t, a.stand, a.alt, a.haenger, a.fehler = (lambda *x: None), None, Stand(), [None, None], 0, None
    monkeypatch.setattr(A, "rle_rahmen", lambda *x: (_ for _ in ()).throw(SystemExit))
    with pytest.raises(SystemExit):
        a.schleife(stop, stand)
    assert stand["lage_ab"] == stand["lage"]["asked"] < stand["zeit"]
