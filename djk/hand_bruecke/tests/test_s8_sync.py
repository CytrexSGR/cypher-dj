# SYNC (PLAY starts on the downbeat), the pairing of press and release, and SHIFT + CUE to the start of the track. Fake reports
# and a fake page server, no device, no network.
import json

import pytest

import deck_page as deck_seite
import s8_fake

PULT = json.loads(s8_fake.PULT_JSON.read_text())["eintraege"]
CHANNEL = {"left": 13, "right": 14}


def note(side, nr, on=True):
    return bytes([(0x90 if on else 0x80) | (CHANNEL[side] - 1), nr, 127 if on else 0])


@pytest.mark.parametrize("side", ["left", "right"])
def test_play_sends_its_plain_note_until_sync_is_on(side):
    g = s8_fake.Geraet()
    g.druecke(f"{side}_play")
    assert g.midi == [note(side, 10), note(side, 10, False)]
    g.midi.clear()
    g.druecke(f"{side}_sync")
    assert g.midi == [], "SYNC is a state of the desk, nothing goes to the core"
    g.druecke(f"{side}_play")
    assert g.midi == [note(side, 62), note(side, 62, False)]
    g.midi.clear()
    g.druecke(f"{side}_sync")
    g.druecke(f"{side}_play")
    assert g.midi == [note(side, 10), note(side, 10, False)]


def test_sync_is_kept_per_side():
    g = s8_fake.Geraet()
    g.druecke("left_sync")
    g.druecke("right_play")
    assert g.midi == [note("right", 10), note("right", 10, False)]


@pytest.mark.parametrize("first, second", [(False, True), (True, False)])
def test_the_release_is_the_one_of_the_note_that_was_sent(first, second):
    g = s8_fake.Geraet()
    g.tasten()
    if first:
        g.druecke("left_sync")
    g.tasten("left_play")
    g.tasten("left_play", "left_sync")     # SYNC flips while PLAY is held
    g.tasten()
    sent = 62 if first else 10
    assert g.midi == [note("left", sent), note("left", sent, False)]


def test_a_cue_held_while_the_view_changes_still_gets_its_release():
    g = s8_fake.Geraet()
    g.tasten()
    g.tasten("left_cue")
    g.tasten("left_cue", "left_shift")
    g.tasten("left_shift")
    g.tasten()
    assert [m for m in g.midi if m[1] == 11] == [note("left", 11), note("left", 11, False)]
    assert g.aufrufe == [], "SHIFT that came after the press does not turn it into TO START"


def test_shift_and_cue_goes_to_the_start_and_sends_no_cue():
    for side, deck in (("left", 1), ("right", 2)):
        g = s8_fake.Geraet()
        g.tasten()
        g.tasten(f"{side}_shift")
        g.tasten(f"{side}_shift", f"{side}_cue")
        g.tasten(f"{side}_cue")
        g.tasten()
        assert [m for m in g.midi if m[1] == 11] == []
        assert g.aufrufe == [("to_start", (deck,))]


def test_a_key_held_when_the_device_goes_away_gets_its_release():
    g = s8_fake.Geraet()
    g.tasten()
    g.tasten("left_cue")
    g.b.release_all()
    assert g.midi == [note("left", 11), note("left", 11, False)]
    g.b.release_all()
    assert len(g.midi) == 2


def standing(side_deck=1, status=1):
    g = s8_fake.Geraet()
    g.b.stand["lage"] = {"decks": [{"deck": side_deck, "status": status, "material_id": "m1"}], "uhr": {"bpm": 120}}
    g.druecke("left_sync")
    return g


def waits(g, status=1, later=0.0):
    return g.b.keys.waits(1, status, g.b.jetzt() + later)


def test_a_start_on_the_downbeat_waits_until_the_deck_runs():
    g = standing()
    g.druecke("left_play")
    assert waits(g)
    assert not waits(g, status=2), "it runs"
    assert not waits(g), "and a later stop does not wait again"


def test_a_second_press_takes_the_waiting_start_back():
    g = standing()
    g.druecke("left_play")
    g.druecke("left_play")
    assert not waits(g), "the core drops a waiting start on the second press"
    g.druecke("left_play")
    assert waits(g)


def test_a_start_the_core_did_not_take_stops_waiting_after_a_bar_and_a_little():
    g = standing()
    g.druecke("left_play")
    assert waits(g, later=2.5), "a bar at 120 bpm is 2 s"
    assert not waits(g, later=3.5)


@pytest.mark.parametrize("sync, status", [(False, 1), (True, 2), (True, 0)])
def test_nothing_waits_without_sync_or_on_a_deck_that_does_not_stand(sync, status):
    g = standing(status=status)
    if not sync:
        g.druecke("left_sync")
    g.druecke("left_play")
    assert not waits(g)


def test_another_track_on_the_deck_drops_the_waiting_start():
    g = standing()
    g.druecke("left_play")
    g.b.keys.follow(None, {1: "m1"})
    assert waits(g)
    g.b.keys.follow(None, {1: "m2"})
    assert not waits(g)


@pytest.mark.parametrize("kanal, deck", [(13, "deck/1"), (14, "deck/2")])
def test_the_map_has_the_play_row_on_the_downbeat(kanal, deck):
    rows = [e for e in PULT if e["nachricht"] == {"typ": "note", "kanal": kanal, "nr": 62}]
    assert rows == [{"nachricht": {"typ": "note", "kanal": kanal, "nr": 62}, "ziel": f"{deck}/play", "art": "taste", "quant": "takt"}]


# -- TO START through the page server ----------------------------------------------------------------------------------

def to_start(monkeypatch, lage, stock):
    calls = []

    def request(path, body=None, timeout=1.0):
        calls.append((path, body))
        return {"/lage": lage, "/bestand": stock}.get(path, {"ok": True})

    monkeypatch.setattr(deck_seite, "_anfrage", request)
    d = deck_seite.DeckSeite.__new__(deck_seite.DeckSeite)
    d.log = lambda *a: None
    return d, calls


def test_to_start_jumps_to_the_first_downbeat_of_the_loaded_version(monkeypatch):
    d, calls = to_start(monkeypatch, {"decks": [{"deck": 1, "material_id": "m1", "basis_bpm": 126}]},
                        [{"material_id": "m1", "basis_bpm": 130, "erste_eins_quell_beat": 3},
                         {"material_id": "m1", "basis_bpm": 126, "erste_eins_quell_beat": 2}])
    d._aktion("to_start", 1, None, None)
    assert calls[-1] == ("/deck/sprung", {"deck": 1, "ziel": 2, "raster": 1})


def test_to_start_ends_a_running_loop_first(monkeypatch):
    d, calls = to_start(monkeypatch, {"decks": [{"deck": 2, "material_id": "m1", "basis_bpm": 126, "loop": {"start": 8, "laenge": 4}}]},
                        [{"material_id": "m1", "basis_bpm": 126, "erste_eins_quell_beat": 0}])
    d._aktion("to_start", 2, None, None)
    assert [c for c in calls if c[0] == "/deck/loop"] == [("/deck/loop", {"deck": 2, "laenge": 0, "raster": 1})]
    assert calls[-1] == ("/deck/sprung", {"deck": 2, "ziel": 0, "raster": 1})


@pytest.mark.parametrize("lage, stock", [({"decks": [{"deck": 1}]}, []), ({"decks": []}, []),
                                         ({"decks": [{"deck": 1, "material_id": "m9", "basis_bpm": 126}]}, [])])
def test_to_start_without_a_track_or_without_its_entry_does_nothing(monkeypatch, lage, stock):
    d, calls = to_start(monkeypatch, lage, stock)
    d._aktion("to_start", 1, None, None)
    assert [c for c in calls if c[1] is not None] == []
