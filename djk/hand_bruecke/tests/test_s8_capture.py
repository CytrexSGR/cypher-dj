# CAPTURE records the shown place into its track of the loop player: 4 bars from the next 4-bar line, with SHIFT an open length
# that a second press ends. Fake reports and a fake page server: no device, no network, no core.
import io
import json
import urllib.error

import pytest

import loopdeck_page as loopdeck_seite
import s8_fake
import s8_view as s8_sicht
from test_s8_places import desk

LETTERS = s8_sicht.LETTERS


def records(g):
    return [c[1] for c in g.aufrufe if c[0] == "aufnehmen"]


@pytest.mark.parametrize("key, place", [(None, 1), ("screen_left_3", 3), ("screen_right_1", 5), ("screen_right_2", 6),
                                        ("screen_right_3", 7), ("screen_left_4", 4)])
def test_capture_records_the_shown_place(key, place):
    g = desk()
    if key:
        g.druecke(f"left_{key}")
    g.aufrufe.clear()
    g.midi.clear()
    g.druecke("left_capture")
    g.druecke("left_shift", "left_capture")
    assert records(g) == [(place, False), (place, True)]
    assert [m for m in g.midi if m[1] == 49] == [], "no note goes to the core"


@pytest.mark.parametrize("key", ["screen_left_2", "screen_right_4"])
def test_capture_on_an_empty_place_does_nothing(key):
    g = desk()
    g.druecke(f"left_{key}")
    g.druecke("left_capture")
    assert records(g) == []


def test_without_a_live_project_or_a_known_place_capture_does_nothing():
    g = desk(session=s8_sicht.NO_PROJECT)
    g.druecke("left_capture")
    assert records(g) == []
    g = desk(session=None)
    g.druecke("left_screen_right_1")
    g.druecke("left_capture")
    assert records(g) == []
    g.druecke("left_hotcue")
    g.druecke("left_capture")
    assert records(g) == [(1, False)], "the own deck is known without a stand"


def test_in_the_loop_player_capture_still_loads_the_deck_loop():
    g = desk()
    g.druecke("right_deck")
    g.druecke("right_capture")
    assert records(g) == []
    assert [c for c in g.aufrufe if c[0] == "senden"] == [("senden", ("/loopdeck/laden", {"track": 5, "quelle": {"von_deck": 2}}))]


# -- through the page server ----------------------------------------------------------------------------------------------

class Server:
    def __init__(self, orders=(), answer=None):
        self.orders, self.answer, self.posts = list(orders), answer, []

    def __call__(self, path, body=None, timeout=1.0):
        if body is None:
            return {"auftraege": self.orders, "belegt": False}
        self.posts.append((path, body, timeout))
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer or {"ok": True, "auftrag": {"id": 7, "zustand": "wartet"}}


def seite(server):
    return loopdeck_seite.LoopdeckSeite(lambda *a: None, {}, anfrage=server, starte=False)


@pytest.mark.parametrize("open_, beats", [(False, 16), (True, 0)])
def test_a_press_orders_the_recording_before_the_fader(open_, beats):
    server = Server()
    seite(server).aufnahme_druck(5, open_)
    assert server.posts == [("/loopdeck/mitschnitt", {"track": 5, "quelle": "container/5", "beats": beats, "abgriff": "vor_fader"},
                             loopdeck_seite.LADEN_S)]


@pytest.mark.parametrize("open_", [False, True])
def test_a_press_while_an_open_recording_of_the_place_runs_ends_it(open_):
    server = Server([{"id": 3, "quelle": "container/6", "beats": 0, "zustand": "laeuft"},
                     {"id": 4, "quelle": "container/5", "beats": 0, "zustand": "laeuft"}])
    seite(server).aufnahme_druck(5, open_)
    assert [(p, b) for p, b, _ in server.posts] == [("/loopdeck/mitschnitt_ende", {"id": 4})]


@pytest.mark.parametrize("order", [{"id": 4, "quelle": "container/5", "track": 5, "beats": 16, "zustand": "fertig"},
                                   {"id": 4, "quelle": "container/5", "track": 5, "beats": 16, "zustand": "gescheitert"},
                                   {"id": 4, "quelle": "container/5", "track": 5, "beats": 0, "zustand": "fertig"},
                                   {"id": 4, "quelle": "container/6", "track": 6, "beats": 16, "zustand": "laeuft"},
                                   {"id": 4, "quelle": "container/5", "track": 2, "beats": 16, "zustand": "laeuft"}])
def test_a_finished_order_or_one_capture_did_not_make_is_left_alone(order):
    server = Server([order])
    seite(server).aufnahme_druck(5, False)
    assert [p for p, _, _ in server.posts] == ["/loopdeck/mitschnitt"]


def pressed(server, order_id=9, state="laeuft"):
    """A bridge whose CAPTURE ordered the 4 bars of place 5: the server took it as `order_id` and lists it since."""
    server.answer = {"ok": True, "auftrag": {"id": order_id, "zustand": "wartet"}}
    s = seite(server)
    s.aufnahme_druck(5, False)
    server.orders.append({"id": order_id, "quelle": "container/5", "track": 5, "beats": 16, "zustand": state})
    server.posts.clear()
    server.answer = None
    return s


@pytest.mark.parametrize("state", ["wartet", "laeuft"])
@pytest.mark.parametrize("open_", [False, True])
def test_a_second_press_cancels_the_fixed_recording_capture_ordered(state, open_):
    server = Server()
    s = pressed(server, state=state)
    s.aufnahme_druck(5, open_)
    assert [(p, b) for p, b, _ in server.posts] == [("/loopdeck/mitschnitt_ende", {"id": 9, "cancel": True})]
    assert s.abgelehnt is None


@pytest.mark.parametrize("open_", [False, True])
def test_a_fixed_recording_of_the_agent_or_the_page_is_not_cancelled(open_):
    server = Server([{"id": 4, "quelle": "container/5", "track": 5, "beats": 64, "zustand": "laeuft"}])
    s = seite(server)
    s.aufnahme_druck(5, open_)
    s.aufnahme_druck(5, open_)
    assert [p for p, _, _ in server.posts] == ["/loopdeck/mitschnitt"] * 2


def test_an_order_the_server_already_had_does_not_become_the_order_of_capture():
    """The server answers a press with the order it has for the same place and tap: that one is someone else's."""
    server = Server([{"id": 4, "quelle": "container/5", "track": 5, "beats": 16, "zustand": "laeuft"}],
                    answer={"ok": True, "auftrag": {"id": 4, "zustand": "laeuft"}})
    s = seite(server)
    s.aufnahme_druck(5, False)
    s.aufnahme_druck(5, False)
    assert [p for p, _, _ in server.posts] == ["/loopdeck/mitschnitt"] * 2


def test_the_own_waiting_recording_is_cancelled_not_the_running_one_before_it():
    server = Server([{"id": 4, "quelle": "container/5", "track": 5, "beats": 64, "zustand": "laeuft"}])
    s = pressed(server, state="wartet")
    s.aufnahme_druck(5, False)
    assert [(p, b) for p, b, _ in server.posts] == [("/loopdeck/mitschnitt_ende", {"id": 9, "cancel": True})]


def test_a_take_that_is_already_recorded_says_so_instead_of_being_cancelled():
    server = Server()
    s = pressed(server)
    server.answer = refused("already_recorded")
    s.aufnahme_druck(5, False)
    assert s.abgelehnt[0] == "REC E refused: already recorded"


def refused(grund):
    return urllib.error.HTTPError("u", 409, "no", {}, io.BytesIO(json.dumps({"ok": False, "grund": grund}).encode()))


@pytest.mark.parametrize("answer, words", [
    (refused("deck_voll"), "REC E refused: its track is full"),
    ({"ok": False, "grund": "warteschlange_voll"}, "REC E refused: too many recordings open"),
    (refused("something_new"), "REC E refused: something_new"),
    (OSError("down"), "REC E refused: no answer")])
def test_a_refusal_is_kept_for_the_screen(answer, words):
    s = seite(Server(answer=answer))
    s.aufnahme_druck(5, False)
    assert s.abgelehnt is not None and s.abgelehnt[0] == words


def test_a_good_order_clears_the_last_refusal():
    server = Server(answer=refused("deck_voll"))
    s = seite(server)
    s.aufnahme_druck(5, False)
    server.answer = None
    s.aufnahme_druck(5, False)
    assert s.abgelehnt is None


def test_the_press_runs_on_its_own_thread(monkeypatch):
    started = []

    class Thread:
        def __init__(self, target=None, args=(), **k):
            self.run = lambda: started.append((target.__name__, args))

        def start(self):
            self.run()

    s = seite(Server())
    monkeypatch.setattr(loopdeck_seite.threading, "Thread", Thread)
    s.aufnehmen(5, True)
    assert started == [("aufnahme_druck", (5, True))]


def test_the_keys_of_slice_4_are_registered():
    import assignment as belegung
    ziele = {e["ziel"] for e in belegung.belegung()}
    for z in ("view/1/record", "view/2/record", "deck/1/roll", "deck/4/roll", "deck/2/slip", "deck/3/slip", "deck/1/loop_move"):
        assert z in ziele, z
    assert s8_fake.PULT_JSON.exists()
