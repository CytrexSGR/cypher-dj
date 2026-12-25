# The APC20 record arm keys (note 48, channel n) as the REC key of place n: record place n into track n of the loop player, before the fader.
# Fake page server and fake device; the bridge wiring is checked with a fake ALSA-free bridge.
import sys
import threading
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import apc_record as R  # noqa: E402


class Seite:
    def __init__(self):
        self.calls, self.liste, self.antwort = [], [], {"ok": True}

    def __call__(self, pfad, body=None, kopf=None):
        self.calls.append((pfad, body, kopf))
        if body is None:
            return {"auftraege": self.liste, "belegt": False}
        return self.antwort

    def posts(self):
        return [(p, b) for p, b, _ in self.calls if b is not None]


def auftrag(n, zustand="laeuft", beats=4, id=1):
    return {"id": id, "quelle": f"container/{n}", "track": n, "beats": beats, "zustand": zustand}


def neu():
    seite, leds, logs = Seite(), [], []
    return R.ApcRecord(lambda *a: logs.append(a), leds.append, holen=seite), seite, leds, logs


def druck(r, n, wert=127):
    genommen = r.vom_apc(bytes([0x90 | n - 1, 48, wert]))
    while not r.q.empty():
        r._arbeite_einen()
    return genommen


def test_a_press_records_the_place_into_its_track_before_the_fader():
    r, seite, _, _ = neu()
    for n in (1, 5, 8):
        assert druck(r, n)
    assert seite.posts() == [("/loopdeck/mitschnitt", {"track": n, "quelle": f"container/{n}", "beats": R.BEATS, "abgriff": "vor_fader"})
                             for n in (1, 5, 8)]
    assert [k for p, b, k in seite.calls if b is not None] == [{"x-djk-quelle": "andreas"}] * 3


def test_releases_and_other_messages_are_not_presses():
    r, seite, _, _ = neu()
    assert r.vom_apc(bytes([0x80, 48, 0])) and r.vom_apc(bytes([0x90, 48, 0])), "taken, no action"
    for data in ([0x90, 49, 127], [0x90, 50, 127], [0xB0, 7, 100], [0x98, 48, 127]):
        assert not r.vom_apc(bytes(data)), data
    assert r.q.empty()


def test_a_second_press_ends_an_open_recording_of_that_place():
    r, seite, _, _ = neu()
    seite.liste = [auftrag(3, beats=0, id=7)]
    druck(r, 3)
    assert seite.posts() == [("/loopdeck/mitschnitt_ende", {"id": 7})]


def test_a_fixed_length_recording_is_not_ended_by_a_press():
    r, seite, _, _ = neu()
    seite.liste = [auftrag(3, beats=4, id=7)]
    druck(r, 3)
    assert [p for p, _ in seite.posts()] == ["/loopdeck/mitschnitt"], "the server answers the same order for the same press"


def test_led_off_blinking_while_waiting_or_running_and_re_sent_after_a_press():
    r, seite, leds, _ = neu()
    r.hole()
    r.zeige(0.0)
    assert leds == [bytes([0x90 | c, 48, 0]) for c in range(8)]
    leds.clear()
    seite.liste = [auftrag(2, "wartet"), auftrag(6)]
    r.hole()
    r.zeige(0.0)
    r.zeige(0.25)
    r.zeige(0.5)
    assert leds == [bytes([0x91, 48, 127]), bytes([0x95, 48, 127]), bytes([0x91, 48, 0]), bytes([0x95, 48, 0]),
                    bytes([0x91, 48, 127]), bytes([0x95, 48, 127])]
    leds.clear()
    seite.liste = []
    r.hole()
    r.zeige(0.25)
    assert leds == [bytes([0x91, 48, 0]), bytes([0x95, 48, 0])], "the orders ended: lamps off"
    leds.clear()
    druck(r, 4)   # the key may have toggled its own lamp: it is set again
    r.zeige(0.25)
    assert leds == [bytes([0x93, 48, 0])]


def test_production_owns_the_lamps_and_they_are_sent_again_afterwards():
    r, seite, leds, _ = neu()
    r.zeige(0.0)
    leds.clear()
    r.zeige(0.0, an=False)
    assert leds == []
    r.zeige(0.0)
    assert len(leds) == 8


@pytest.mark.parametrize("grund", ["deck_voll", "projekt_offen"])
def test_a_refusal_leaves_the_lamp_off_and_writes_one_log_line(grund):
    r, seite, leds, logs = neu()
    seite.antwort = {"ok": False, "grund": grund, "text": "no"}
    druck(r, 2)
    r.zeige(0.0)
    assert bytes([0x91, 48, 0]) in leds and bytes([0x91, 48, 127]) not in leds
    assert len(logs) == 1 and grund in str(logs[0])


def test_a_page_server_that_is_away_logs_once_per_press_and_keeps_going():
    def weg(*a):
        raise OSError("down")

    logs = []
    r = R.ApcRecord(lambda *a: logs.append(a), lambda d: None, holen=weg)
    r.hole()
    r.hole()
    assert len(logs) == 1
    r.vom_apc(bytes([0x90, 48, 127]))
    r._arbeite_einen()
    assert len(logs) == 2


# -- the bridge --------------------------------------------------------------------------------------------------------------------------
class Seq:
    def __init__(self, ein, stop):
        self.ein, self.stop = ein, stop

    def receive(self):
        if not self.ein:
            self.stop.set()
            return []
        a, self.ein = self.ein, []
        return a

    def connect_from(self, *a):
        pass

    connect_to = connect_from


def bruecke(nachrichten, monkeypatch, produktion=False):
    """The MIDI loop of pult_bruecke with no thread and no device: what goes to the kern and what the record keys take."""
    import pult_bridge as pult_bruecke
    b = pult_bruecke.Bruecke.__new__(pult_bruecke.Bruecke)
    b.stop = threading.Event()
    b.p_apc_ein, b.p_led = 1, 2
    b.apc_konsole = set()
    b.seq, b.lock = Seq([(1, m) for m in nachrichten], b.stop), threading.Lock()
    b.verbinden = lambda: None

    class Aus:
        def __init__(self, an):
            self._an, self.got = an, []

        def an(self):
            return self._an

        def vom_apc(self, d):
            self.got.append(d)
            return False

    b.apc, b.apc_session = Aus(produktion), Aus(False)
    b.apc_record, seite, _, _ = neu()
    b.kern, b.senden = [], None
    b.senden = b.kern.append
    monkeypatch.setattr(pult_bruecke.threading, "Thread", lambda *a, **k: type("T", (), {"start": lambda s: None})())
    for n in ("apc", "apc_session", "apc_record"):
        getattr(b, n).starte = lambda stop, **k: None
    b.launchpad_kwargs = lambda: {}
    b.lauf()
    return b


def test_the_bridge_takes_note_48_in_the_dj_console_view_and_forwards_the_rest(monkeypatch):
    b = bruecke([bytes([0x94, 48, 127]), bytes([0x94, 49, 127])], monkeypatch)
    assert b.apc_record.q.qsize() == 1 and b.kern == [bytes([0x94, 49, 127])]


def test_in_production_the_arm_key_stays_with_the_project_mixer(monkeypatch):
    b = bruecke([bytes([0x94, 48, 127])], monkeypatch, produktion=True)
    assert b.apc_record.q.empty() and b.apc.got == [bytes([0x94, 48, 127])]


def test_the_launchpad_gets_the_view_the_player_and_the_recordings():
    import loopdeck_page as loopdeck_seite
    import pult_bridge as pult_bruecke
    b = pult_bruecke.Bruecke.__new__(pult_bruecke.Bruecke)
    b.loopdeck = loopdeck_seite.LoopdeckSeite(lambda *a: None, {}, starte=False)
    b.apc = type("A", (), {"lage": {"ansicht": "studio"}})()
    b.apc_record, seite, _, _ = neu()
    k = b.launchpad_kwargs()
    assert k["ansicht"]() == "studio" and k["spieler"]() is None and k["auftraege"]() == []
    k["gebraucht"](True)
    assert b.loopdeck.braucht_stand()
    seite.liste = [auftrag(2)]
    b.apc_record.hole()
    assert k["auftraege"]() == [auftrag(2)]
