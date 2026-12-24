# Four decks on the two sides of the S8: the left side plays A or C, the right one B or D. A key around the screen that names a
# track (or empty) place of the side moves PLAY, CUE, SYNC, hot cues, loop, strip and the stem faders there; the core is told where
# the faders stand, so no value jumps. Fake reports and a fake page server: no device, no network, no core.
import collections
import io
import json
import queue
import threading
import urllib.error

import pytest

import deck_page as deck_seite
import s8_fake
import s8_map as K
import s8_view as s8_sicht
from test_s8_places import desk, pad_frames

TRACKS = {"container": [{"buchstabe": b, "typ": t, "name": n} for b, t, n in (
    ("A", "track", ""), ("B", "track", ""), ("C", "track", ""), ("D", "leer", ""),
    ("E", "seq", "acid line"), ("F", "maschine", "rawline"), ("G", "stems", "vox"), ("H", "leer", ""), ("L", "loops", "loops"))]}
RAW = 2039      # a raw fader position that is 7-bit 63
SECOND = {"left": ("screen_left_3", 3, 13), "right": ("screen_left_4", 4, 14)}   # the key, the deck, the MIDI channel
FIRST = {"left": ("screen_left_1", 1, 13), "right": ("screen_left_2", 2, 14)}


def v7(raw):
    return K.zu_7bit(raw, "lin")


def note(channel, nr, on=True):
    return bytes([(0x90 if on else 0x80) | (channel - 1), nr, 127 if on else 0])


def cc(channel, nr, value):
    return bytes([0xB0 | (channel - 1), nr, value])


def faders(side, *values):
    return {f"{side}_fader_{n}": v for n, v in enumerate(values, 1)}


def told(g):
    """The fader positions the bridge told the core, per call: [[(path, 7-bit value)]]."""
    return [c[1][0] for c in g.aufrufe if c[0] == "stellung"]


# -- the model ----------------------------------------------------------------------------------------------------------

def test_the_left_side_plays_a_or_c_and_the_right_side_b_or_d():
    assert s8_sicht.DECKS_OF_SIDE == {1: (1, 3), 2: (2, 4)}


@pytest.mark.parametrize("side, place, deck", [(1, 3, 3), (1, 1, 1), (1, 2, 1), (1, 4, 1), (1, 5, 1), (2, 4, 4), (2, 2, 2),
                                               (2, 1, 2), (2, 3, 2), (2, 7, 2)])
def test_only_a_deck_of_the_side_moves_its_transport(side, place, deck):
    s = s8_sicht.Side(side)
    s.show(place, TRACKS)
    assert (s.place, s.deck) == (place, deck)


def test_a_place_with_something_else_than_a_track_leaves_the_deck():
    session = {"container": [dict(c, typ="strudel") if c["buchstabe"] == "C" else c for c in TRACKS["container"]]}
    s = s8_sicht.Side(1)
    s.show(3, session)
    assert (s.place, s.deck) == (3, 1)
    assert s8_sicht.mode(s, session, loops=False) == "stream"
    s.show(3, None)
    assert (s.place, s.deck) == (3, 3), "without a stand every deck can be chosen"


def test_home_returns_to_the_deck_the_side_has_now():
    s = s8_sicht.Side(1)
    s.show(3, TRACKS)
    s.show(6, TRACKS)
    s.home()
    assert (s.place, s.deck) == (3, 3)
    assert s8_sicht.mode(s, TRACKS, loops=False) == "deck"


# -- transport ------------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("side", ["left", "right"])
def test_play_cue_and_sync_go_to_the_second_deck(side):
    key, deck, channel = SECOND[side]
    g = desk(TRACKS)
    g.druecke(f"{side}_{key}")
    g.midi.clear()
    g.druecke(f"{side}_play")
    g.druecke(f"{side}_cue")
    g.druecke(f"{side}_sync")
    g.druecke(f"{side}_play")
    assert g.midi == [note(channel, 60), note(channel, 60, False), note(channel, 61), note(channel, 61, False),
                      note(channel, 63), note(channel, 63, False)]


def test_sync_belongs_to_the_deck_not_to_the_side():
    g = desk(TRACKS)
    g.druecke("left_sync")
    g.druecke("left_screen_left_3")
    g.midi.clear()
    g.druecke("left_play")
    assert g.midi[0] == note(13, 60), "SYNC is on for A, not for C"


def test_a_key_held_across_a_deck_change_releases_the_note_it_sent():
    g = desk(TRACKS)
    g.tasten()
    g.tasten("left_cue")
    g.tasten("left_cue", "left_screen_left_3")
    g.tasten()
    assert [m for m in g.midi if m[1] in (11, 61)] == [note(13, 11), note(13, 11, False)]


@pytest.mark.parametrize("target, deck", [("deck/3/play", 60), ("deck/3/cue", 61)])
def test_the_map_has_the_rows_of_the_second_decks(target, deck):
    rows = s8_fake.pult_rows()
    assert rows[("note", 13, deck)]["ziel"] == target
    assert rows[("note", 14, deck)]["ziel"] == target.replace("/3/", "/4/")


def test_the_map_has_the_downbeat_and_stem_rows_of_the_second_decks():
    rows = s8_fake.pult_rows()
    for channel, deck in ((13, 3), (14, 4)):
        assert rows[("note", channel, 63)]["ziel"] == f"deck/{deck}/play" and rows[("note", channel, 63)]["quant"] == "takt"
        for n, stem in enumerate(("drums", "bass", "other", "vocals")):
            row = rows[("cc", channel, 28 + n)]
            first = rows[("cc", channel, 24 + n)]
            assert row["ziel"] == f"deck/{deck}/stem/{stem}" and row["kurve"] == first["kurve"] and row["art"] == "absolut"


# -- the stem faders ------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("side", ["left", "right"])
def test_on_a_deck_change_the_core_is_told_the_fader_positions_and_nothing_is_sent(side):
    key, deck, channel = SECOND[side]
    g = desk(TRACKS)
    g.analog(faders(side, RAW, RAW, 3000, 0))
    g.analog(faders(side, RAW, RAW, 3000, 0))
    g.midi.clear()
    g.druecke(f"{side}_{key}")
    stems = ("drums", "bass", "other", "vocals")
    assert told(g) == [[(f"deck/{deck}/stem/{s}", v7(r)) for s, r in zip(stems, (RAW, RAW, 3000, 0))]]
    g.analog(faders(side, RAW, RAW, 3000, 0))
    assert [m for m in g.midi if m[0] & 0xF0 == 0xB0] == [], "a fader nobody moved sends nothing to the new deck"
    g.analog(faders(side, RAW, 1000, 3000, 0))
    assert [m for m in g.midi if m[0] & 0xF0 == 0xB0] == [cc(channel, 29, v7(1000))]
    g.aufrufe.clear()
    first_key, first, _ = FIRST[side]
    g.druecke(f"{side}_{first_key}")
    assert told(g) == [[(f"deck/{first}/stem/{s}", v7(r)) for s, r in zip(stems, (RAW, 1000, 3000, 0))]]


def test_showing_another_place_without_a_deck_change_tells_nothing():
    g = desk(TRACKS)
    g.analog(faders("left", RAW, RAW, RAW, RAW))
    for key in ("screen_left_2", "screen_right_1", "screen_left_1"):
        g.druecke(f"left_{key}")
    assert told(g) == []


def test_faders_that_never_reported_are_not_told():
    g = desk(TRACKS)
    g.druecke("left_screen_left_3")
    assert told(g) == []


def test_a_mute_stays_with_its_deck():
    g = desk(TRACKS)
    g.analog(faders("left", RAW, RAW, RAW, RAW))
    g.druecke("left_on_1")
    g.druecke("left_screen_left_3")
    g.midi.clear()
    g.analog(faders("left", 1000, RAW, RAW, RAW))
    assert g.midi == [cc(13, 28, v7(1000))], "deck C is not muted: its fader is sent"
    g.midi.clear()
    g.druecke("left_on_2")
    assert g.midi == [cc(13, 29, v7(RAW)), cc(13, 29, 0)]
    assert g.b.keys.is_muted(1, 1) and g.b.keys.is_muted(3, 2) and not g.b.keys.is_muted(3, 1)
    g.druecke("left_screen_left_1")
    g.midi.clear()
    g.analog(faders("left", 2000, RAW, RAW, RAW))
    assert g.midi == [], "back on A its first stem is still muted"


# -- the other controls of the deck -----------------------------------------------------------------------------------

def test_pads_loop_to_start_library_and_loop_size_act_on_the_shown_deck():
    g = desk(TRACKS)
    g.druecke("left_screen_left_3")
    g.aufrufe.clear()
    g.druecke("left_pad_2")
    g.druecke("left_loop")
    g.druecke("left_shift", "left_cue")
    g.tasten(nibble={1: 0x00})
    g.tasten(nibble={1: 0x10})
    g.tasten(nibble={1: 0x11})
    calls = [c for c in g.aufrufe if c[0] != "stellung"]
    assert calls == [("hotcue", (3, 2)), ("loop", (3, 4)), ("to_start", (3,)), ("loop_groesse", (3, 8))]
    assert g.b.loop_groesse == {1: 4, 2: 4, 3: 8, 4: 4}
    assert g.b.library.view(1)["target"] == "C", "the library loads onto the shown deck"


def test_the_screen_dials_zoom_and_jump():
    g = desk(TRACKS)

    def turn(dial, counts, start):
        g.analog(encoder={f"left_screen_encoder_{dial}": start})
        g.analog(encoder={f"left_screen_encoder_{dial}": (start + counts) % 1000})

    assert g.b.stand["zoom"][1] == 32
    turn(3, 40, 0)
    assert g.b.stand["zoom"] == {1: 16, 2: 32}, "clockwise shows fewer bars"
    turn(3, -120, 40)
    assert g.b.stand["zoom"][1] == 64, "clamped at sixteen bars"
    g.druecke("left_screen_left_3")
    g.aufrufe.clear()
    turn(4, 80, 0)
    assert [c for c in g.aufrufe if c[0] == "spulen"] == [("spulen", (3, 2))]
    g.tasten("left_shift")
    g.aufrufe.clear()
    turn(4, -40, 80)
    assert [c for c in g.aufrufe if c[0] == "spulen"] == [("spulen", (3, -4))]


def test_the_lights_are_those_of_the_shown_deck():
    g = desk(TRACKS)
    g.b.stand["cues"] = {3: {1: 0.0}}
    dim = pad_frames(g)[0x80]
    g.druecke("left_screen_left_3")
    assert pad_frames(g)[0x80] != dim


# -- where a fader stands, told to the core ---------------------------------------------------------------------------

STEMS = ("drums", "bass", "other", "vocals")


@pytest.mark.parametrize("side", ["left", "right"])
def test_a_deck_chosen_out_of_the_loop_player_is_told_where_the_faders_stand(side):
    key, deck, _ = SECOND[side]
    g = desk(TRACKS)
    g.analog(faders(side, RAW, RAW, 3000, 0))
    g.druecke(f"{side}_deck")           # the loop player; no fader is touched there
    g.aufrufe.clear()
    g.midi.clear()
    g.druecke(f"{side}_{key}")
    assert [(f"deck/{deck}/stem/{s}", v7(r)) for s, r in zip(STEMS, (RAW, RAW, 3000, 0))] in told(g)
    g.analog(faders(side, RAW, RAW, 3000, 0))
    assert [m for m in g.midi if m[0] & 0xF0 == 0xB0] == [], "a fader nobody moved sends nothing to the new deck"


def test_the_first_report_after_a_claim_tells_the_core_where_the_deck_faders_stand():
    """After a restart or a replug the core still holds the old positions: the next move would scale from there and jump."""
    g = desk(TRACKS)
    values = {**faders("left", RAW, 0, 3000, RAW), **faders("right", 1000, 1000, 1000, 1000), "left_fx_dial_4": RAW}
    g.analog(values)
    rows = dict(row for call in g.told_at_claim for row in call)
    assert [rows[f"deck/1/stem/{s}"] for s in STEMS] == [v7(RAW), 0, v7(3000), v7(RAW)]
    assert [rows[f"deck/2/stem/{s}"] for s in STEMS] == [v7(1000)] * 4
    assert rows["color/param"] == v7(RAW) and rows["duck/tiefe"] == 0, "the fourth knobs are absolute rows as well"
    assert not [p for p in rows if p.startswith(("deck/1/fader", "place/", "xfader"))], "the mixer has its own soft takeover"
    assert g.midi == [], "nothing is sent, only told"
    g.analog(values)
    assert told(g) == [], "once per claim"
    g.b.gesendet.clear()
    g.alt2, g.told_at_claim = None, []   # the S8 was claimed again
    g.analog(values)
    assert dict(row for call in g.told_at_claim for row in call)["deck/1/stem/drums"] == v7(RAW)


def test_a_value_sent_over_midi_overtakes_a_position_still_on_its_way():
    g = desk(TRACKS)
    g.analog(faders("left", RAW, RAW, RAW, RAW))
    g.analog(faders("left", 1000, RAW, RAW, RAW))
    assert g.b.deck.overtaken_rows == ["deck/1/stem/drums"]
    g.druecke("left_on_2")
    assert g.b.deck.overtaken_rows[1:] == ["deck/1/stem/bass"] * 2


def stellungen(*rows):
    return [{"pfad": p, "wert": w} for p, w in rows]


def test_the_positions_go_to_the_page_server_as_0_to_1(monkeypatch):
    calls = []
    monkeypatch.setattr(deck_seite, "_anfrage", lambda path, body=None, timeout=1.0: calls.append((path, body)) or {"ok": True})
    p = deck_seite.Positions(lambda *a: None, thread=False)
    p.tell([("deck/3/stem/drums", 127), ("deck/3/stem/bass", 0)])
    assert p.work() is True
    assert calls == [("/controller/stellung", {"stellungen": stellungen(("deck/3/stem/drums", 1.0), ("deck/3/stem/bass", 0.0))})]
    assert p.work() is True and len(calls) == 1, "told once"


def test_a_position_the_page_did_not_take_is_sent_again_with_the_newest_value(monkeypatch):
    calls, down = [], [True]

    def request(path, body=None, timeout=1.0):
        calls.append(body["stellungen"])
        if down[0]:
            raise TimeoutError("hanging")
        return {"ok": True}

    monkeypatch.setattr(deck_seite, "_anfrage", request)
    p = deck_seite.Positions(lambda *a: None, thread=False)
    p.tell([("deck/1/stem/drums", 127), ("deck/1/stem/bass", 0)])
    assert p.work() is False
    p.tell([("deck/1/stem/drums", 0)])
    p.overtaken("deck/1/stem/bass")   # a move went out over MIDI: the old position would be wrong now
    down[0] = False
    assert p.work() is True
    assert calls[-1] == stellungen(("deck/1/stem/drums", 0.0))


def test_what_waits_for_a_position_runs_only_after_the_page_server_took_it(monkeypatch):
    ran, down, waited = [], [True], []

    def request(path, body=None, timeout=1.0):
        if down[0]:
            raise TimeoutError("hanging")
        ran.append("posted")
        return {"ok": True}

    monkeypatch.setattr(deck_seite, "_anfrage", request)
    monkeypatch.setattr(deck_seite.time, "sleep", waited.append)
    p = deck_seite.Positions(lambda *a: None, thread=False)
    p.tell([("deck/1/trim", 64)], then=lambda: ran.append("value"))
    assert p.work() is False and ran == []
    down[0] = False
    assert p.work() is True and ran == ["posted", "value"]
    assert waited == [deck_seite.TELL_SETTLE_S], "the value goes over ALSA, the position over the network: give that a head start"
    assert p.work() is True and ran == ["posted", "value"], "once"


def test_nothing_waits_for_a_position_that_a_value_overtook(monkeypatch):
    ran = []
    monkeypatch.setattr(deck_seite, "_anfrage", lambda path, body=None, timeout=1.0: {"ok": True})
    p = deck_seite.Positions(lambda *a: None, thread=False)
    p.tell([("deck/1/trim", 64)], then=lambda: ran.append("value"))
    p.overtaken("deck/1/trim")
    assert p.work() is True and ran == []


def test_what_waits_for_a_refused_position_runs_so_that_no_control_stays_dead(monkeypatch):
    ran = []

    def request(path, body=None, timeout=1.0):
        raise urllib.error.HTTPError(path, 400, "no", {}, io.BytesIO(b'{"fehler": "ungueltig"}'))

    def broken():
        raise RuntimeError("must not end the sender")

    monkeypatch.setattr(deck_seite, "_anfrage", request)
    p = deck_seite.Positions(lambda *a: None, thread=False)
    p.tell([("deck/1/trim", 64)], then=broken)
    p.tell([("deck/2/trim", 64)], then=lambda: ran.append("value"))
    assert p.work() is True and ran == ["value"]


def test_a_position_the_page_refuses_is_not_sent_for_ever(monkeypatch):
    calls = []

    def request(path, body=None, timeout=1.0):
        calls.append(body)
        raise urllib.error.HTTPError(path, 400, "no", {}, io.BytesIO(b'{"fehler": "ungueltig"}'))

    monkeypatch.setattr(deck_seite, "_anfrage", request)
    p = deck_seite.Positions(lambda *a: None, thread=False)
    p.tell([("deck/1/stem/drums", 127)])
    assert p.work() is True and p.work() is True and len(calls) == 1


def test_a_hanging_deck_request_does_not_hold_the_positions_back(monkeypatch):
    release, told_, tries = threading.Event(), threading.Event(), []

    def request(path, body=None, timeout=1.0):
        if path.startswith("/deck/hotcues"):
            release.wait(5)
        if path == "/controller/stellung":
            tries.append(body)
            if len(tries) == 1:
                raise OSError("not yet")
            told_.set()
        return {}

    monkeypatch.setattr(deck_seite, "_anfrage", request)
    monkeypatch.setattr(deck_seite, "TELL_RETRY_S", 0.01)
    d = deck_seite.DeckSeite(lambda *a: None)
    d.hotcue(1, 1)
    d.stellung([("deck/1/stem/drums", 64)])
    try:
        assert told_.wait(2.0), "the position is told while the hot cue request hangs, and again after a failure"
    finally:
        release.set()


def test_the_tempo_request_sends_the_newest_bpm_and_reports_a_refusal(monkeypatch):
    calls, said = [], []

    def request(path, body=None, timeout=1.0):
        calls.append((path, body))
        if body["bpm"] > 150:
            raise urllib.error.HTTPError(path, 409, "no", {}, io.BytesIO(json.dumps({"fehler": "tempo_gesperrt"}).encode()))
        return {"ok": True}

    monkeypatch.setattr(deck_seite, "_anfrage", request)
    d = deck_seite.DeckSeite.__new__(deck_seite.DeckSeite)
    d.log, d.q, d._vorne = (lambda *a: None), queue.Queue(), collections.deque()
    d.q.put(("tempo", None, 127.0, said.append))
    d._aktion("tempo", None, 126.1, said.append)
    assert calls == [("/tempo", {"bpm": 127.0})] and said == []
    d._aktion("tempo", None, 151.0, said.append)
    assert said == ["tempo_gesperrt"]


# -- SHIFT + touch strip ----------------------------------------------------------------------------------------------

def test_shift_and_the_strip_seek_in_the_deck_of_the_side():
    g = desk(TRACKS)
    g.b.stand["lage"] = {"decks": [{"deck": 1, "status": 1}, {"deck": 3, "status": 1, "loop": {"start": 0, "laenge": 4}}]}
    g.druecke("left_screen_left_3")
    g.aufrufe.clear()
    g.tasten("left_shift")
    g.tasten("left_shift", strip={"left": 500})
    g.tasten("left_shift", strip={"left": 700})   # 200 of 930 steps of the strip are 14 of 64 beats
    g.tasten("left_shift")
    assert g.aufrufe == [("loop", (3, 0)), ("spulen", (3, 14))]
