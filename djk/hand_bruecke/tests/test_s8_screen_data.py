# What the screen loop keeps from the page server: events of /strom, the session stand, the levels of the places, drawing times.
# No device, no network.
import io
import sys
import threading
import time
import urllib.error
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

pytest.importorskip("numpy")
pytest.importorskip("PIL")

import s8_display as s8_anzeige  # noqa: E402
import s8_view as s8_sicht  # noqa: E402


class NoThread:
    def __init__(self, target=None, **k):
        pass

    def start(self):
        pass


@pytest.fixture
def stand(monkeypatch):
    monkeypatch.setattr(s8_anzeige.threading, "Thread", NoThread)
    s = s8_anzeige.Stand(lambda *a: None)
    s.start = lambda fn: fn()   # readers of the page server run at once here
    s.clock = [100.0]
    s.jetzt = lambda: s.clock[0]
    return s


def refused(code, body):
    return urllib.error.HTTPError("u", code, "no", {}, io.BytesIO(body))


def test_a_level_counts_for_a_second_and_a_place_runs_two_seconds_after_it(stand):
    stand.take({"a": "/pegel", "f": {"kanal": "place/6", "spitze_db": -12.0}})
    assert stand.level("place/6") == -12.0 and stand.running(6) is True
    stand.clock[0] += 1.5
    assert stand.level("place/6") is None and stand.running(6) is True
    stand.clock[0] += 1.0
    assert stand.running(6) is False
    stand.take({"a": "/pegel", "f": {"kanal": "place/6", "spitze_db": -90.0}})
    assert stand.running(6) is False   # silence is not running


def test_a_deck_runs_by_its_transport(stand):
    stand.take({"a": "/zustand/deck", "f": {"deck": 1, "status": 2}})
    assert stand.running(1) is True and stand.running(2) is False
    stand.take({"a": "/zustand/deck", "f": {"deck": 1, "status": 1}})
    assert stand.running(1) is False


def test_the_session_stand_is_read_again_after_two_seconds_or_a_project_event(stand, monkeypatch):
    answers = [{"container": [{"typ": "track"}], "szenen": []}]
    calls = []
    monkeypatch.setattr(s8_anzeige, "holen", lambda pfad, **k: calls.append(pfad) or answers[-1])
    assert stand.session_now() == answers[0] and stand.session_now() == answers[0]
    assert calls == ["/session/stand"]
    stand.clock[0] += 2.1
    stand.session_now()
    stand.take({"a": "proj", "f": {}})
    stand.session_now()
    assert len(calls) == 3


def test_no_live_project_is_told_apart_from_a_server_that_does_not_answer(stand, monkeypatch):
    def fail(error):
        def holen(pfad, **k):
            raise error
        return holen

    monkeypatch.setattr(s8_anzeige, "holen", lambda pfad, **k: {"container": []})
    assert stand.session_now() == {"container": []}
    stand.clock[0] += 3
    monkeypatch.setattr(s8_anzeige, "holen", fail(OSError("down")))
    assert stand.session_now() == {"container": []}   # the last stand stays
    stand.clock[0] += 3
    monkeypatch.setattr(s8_anzeige, "holen", fail(refused(409, b'{"ok": false, "grund": "kein_projekt"}')))
    assert stand.session_now() == s8_sicht.NO_PROJECT
    stand.clock[0] += 3
    monkeypatch.setattr(s8_anzeige, "holen", fail(refused(500, b"oops")))
    assert stand.session_now() == s8_sicht.NO_PROJECT


def test_the_draw_time_is_reported_once_a_minute():
    times = s8_anzeige.DrawTimes(now=0.0)
    for ms in (4.0, 6.0, 20.0):
        assert times.add(ms, now=1.0) is None
    line = times.add(10.0, now=61.0)
    assert line == "S8 screens: drawing 10.0 ms on average, 20.0 ms at most, 4 pictures"
    assert times.add(3.0, now=62.0) is None


def test_a_slow_session_stand_does_not_hold_the_drawing_back(monkeypatch):
    release = threading.Event()

    def slow(pfad, **k):
        release.wait(5)
        return {"container": [], "szenen": []}

    monkeypatch.setattr(s8_anzeige, "holen", slow)
    monkeypatch.setattr(s8_anzeige.Stand, "_strom", lambda self: None)
    s = s8_anzeige.Stand(lambda *a: None)
    t0 = time.monotonic()
    assert s.session_now() is None and s.session_now() is None
    assert time.monotonic() - t0 < 0.5
    release.set()
    while s.session_now() is None and time.monotonic() - t0 < 5:
        time.sleep(0.01)
    assert s.session_now() == {"container": [], "szenen": []}


def test_the_stem_values_of_the_core_come_from_the_event_stream(stand):
    assert stand.stem_values() is None, "nothing is known before the first event"
    stand.take({"a": "/e/regler", "f": {"pfad": "deck/1/stem/bass", "wert": -200.0}})
    assert stand.stem_values() is None
    stand.take({"a": "stand", "f": {"regler": {"deck/1/stem/drums": -200.0, "deck/1/fader": -6.0}}})
    values = stand.stem_values()
    assert values == {(1, 1): -200.0}, "only rows the server has a value for"
    stand.take({"a": "/e/regler", "f": {"pfad": "deck/2/stem/vocals", "wert": -12.0}})
    assert stand.stem_values()[2, 4] == -12.0


def test_whether_a_loaded_version_has_stems_comes_from_the_stock_list(stand, monkeypatch):
    calls = []
    stock = [{"material_id": "m1", "basis_bpm": 126, "fassung": 1, "stems": False},
             {"material_id": "m2", "basis_bpm": 126, "fassung": 2, "stems": True}]
    monkeypatch.setattr(s8_anzeige, "holen", lambda pfad, **k: calls.append(pfad) or stock)

    def load(material, version):
        stand.take({"a": "/zustand/deck", "f": {"deck": 1, "material_id": material, "basis_bpm": 126, "fassung": version}})
        return stand.has_stems(1)

    assert stand.has_stems(1) is None
    assert load("", 0) is False, "an empty deck has no stems to mute"
    assert load("m1", 1) is False and load("m2", 2) is True and calls == ["/bestand"]
    assert load("m2", 1) is False, "the list leaves out a version that a later one repeats with stems"
    assert load("m9", 1) is None
    stock.append({"material_id": "m9", "basis_bpm": 126, "fassung": 1, "stems": False})
    stand.take({"a": "/e/geladen", "f": {"deck": 1, "material_id": "m9"}})
    assert load("m9", 1) is False and calls == ["/bestand", "/bestand"]


def test_stems_swapped_in_under_a_deck_are_read_from_the_stock_list_at_once(stand, monkeypatch):
    calls = []
    stock = [{"material_id": "m1", "basis_bpm": 126, "fassung": 1, "stems": False}]
    monkeypatch.setattr(s8_anzeige, "holen", lambda pfad, **k: calls.append(pfad) or stock)

    def shows(version):
        stand.take({"a": "/zustand/deck", "f": {"deck": 1, "material_id": "m1", "basis_bpm": 126, "fassung": version}})
        return stand.has_stems(1)

    assert shows(1) is False
    stock.append({"material_id": "m1", "basis_bpm": 126, "fassung": 2, "stems": True})   # made meanwhile; a swap sends no /e/geladen
    assert shows(1) is False and calls == ["/bestand"]
    assert shows(2) is True and calls == ["/bestand", "/bestand"]
    assert shows(2) is True and len(calls) == 2, "not again for every picture of the deck"


def test_the_open_recordings_and_the_core_beat_come_from_the_event_stream(stand):
    assert stand.open_orders() == [] and stand.beat_now() is None
    order = {"id": 1, "quelle": "container/5", "beats": 16, "zustand": "laeuft", "ab_beat": 32}
    stand.take({"a": "kanal_export", "f": {"auftraege": [order, dict(order, id=2, zustand="fertig")]}})
    assert stand.open_orders() == [order]
    stand.take({"a": "/uhr", "f": {"beat": 20.0, "bpm": 120.0}})
    stand.clock[0] += 1.0
    assert stand.beat_now() == pytest.approx(22.0)
    stand.clock[0] += 5.0
    assert stand.beat_now() is None, "an old clock is no clock"
    failed = dict(order, zustand="gescheitert", grund="deck_voll")
    stand.take({"a": "kanal_export", "f": {"auftraege": [failed]}})
    assert stand.open_orders() == [] and stand.failed_order()["grund"] == "deck_voll"
    stand.clock[0] += 5.0
    assert stand.failed_order() is None


def test_a_finished_recording_is_named_for_a_moment(stand):
    assert stand.finished_order() is None
    done = {"id": 2, "quelle": "container/5", "track": 5, "zustand": "fertig", "zelle": 3}
    stand.take({"a": "kanal_export", "f": {"auftraege": [done]}})
    assert stand.finished_order() == done
    stand.take({"a": "kanal_export", "f": {"auftraege": []}})   # it left the list
    assert stand.finished_order() == done
    stand.clock[0] += 5.0
    assert stand.finished_order() is None


def test_the_screen_loop_says_when_it_asked_for_what_it_knows(stand, monkeypatch):
    def holen(pfad, **k):
        stand.clock[0] += 1.0   # every answer takes a second
        return {}

    monkeypatch.setattr(s8_anzeige, "holen", holen)
    never = float("-inf")
    assert stand.read_at("machine") == never
    stand.machine(1)            # asked at 100
    assert stand.read_at("machine") == 100.0 and stand.read_at("seq") == stand.read_at("levels") == never
    stand.seq_platz(5)
    stand.track_faders()
    assert (stand.read_at("seq"), stand.read_at("levels")) == (101.0, 102.0)


def test_slip_is_read_per_deck_and_again_after_a_press(stand, monkeypatch):
    calls, state = [], {"an": False}
    monkeypatch.setattr(s8_anzeige, "holen", lambda pfad, **k: calls.append(pfad) or dict(state))
    assert stand.slip_on(3) is False and calls == ["/deck/slip?deck=3"]
    state["an"] = True
    assert stand.slip_on(3) is False
    stand.slip_changed(3)
    assert stand.slip_on(3) is True
