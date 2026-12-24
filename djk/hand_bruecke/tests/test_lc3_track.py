# Tests of lc3 Track left/right (S7): a press steps the ring of synths on the page server and the
# display names the synth for a moment. The device is a fake ALSA client that is fed MIDI like the real one would deliver it.
import json
import sys
import threading
import time
import urllib.error
from pathlib import Path


sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import lc3  # noqa: E402

LINKS, RECHTS = lc3.TRACK_CC or (103, 102)
LERNEN = {"controller": [{"platz": 2, "port": "Midi-Bridge:LC3 1: DAW In (capture)", "name": "LC3 1"}], "zuordnungen": []}
FOKUS = {"plaetze": [{"platz": 2, "programm": {"nr": 1, "von": 4, "name": "OSCILLATORS · MIXER"}}]}
ANTWORT = {"ok": True, "gewechselt": True, "nr": 2, "von": 5, "name": "Track 3", "graph": "synth-poly"}


def cc(nr, wert=127, kanal=1):
    return bytes([0xB0 | (kanal - 1), nr, wert])


def texte(nachrichten):
    """The display texts (target 54 = overlay) among the sent messages, as strings in the order sent."""
    kopf = lc3.KOPF + bytes([0x06, lc3.ANZEIGE_OVERLAY])
    return [n[len(kopf) + 1:-1].decode() for n in nachrichten if n[:len(kopf)] == kopf]


def test_the_track_buttons_as_seen_on_the_unit():
    assert lc3.TRACK_CC == (103, 102), "lamp 103 is the left Track button, 102 the right one"
    assert lc3.track_schritt(cc(103)) == -1 and lc3.track_schritt(cc(102)) == 1
    assert lc3.unbekannter_druck(cc(103)) is None


def test_without_ccs_the_buttons_do_nothing(monkeypatch):
    monkeypatch.setattr(lc3, "TRACK_CC", None)
    assert lc3.track_ccs() == {}
    assert lc3.track_schritt(cc(LINKS)) is None and lc3.track_schritt(cc(RECHTS)) is None
    assert lc3.unbekannter_druck(cc(LINKS)) == (1, LINKS), "an unknown press is still logged: that is the measurement"


def test_track_cc_means_left_and_right(monkeypatch):
    monkeypatch.setattr(lc3, "TRACK_CC", (LINKS, RECHTS))
    assert lc3.track_ccs() == {LINKS: -1, RECHTS: 1}
    assert lc3.track_schritt(cc(LINKS)) == -1 and lc3.track_schritt(cc(RECHTS)) == 1
    assert lc3.track_schritt(cc(RECHTS, kanal=7)) == 1, "any channel, like the Page buttons"
    assert lc3.track_schritt(cc(RECHTS, 0)) is None, "a release is no press"
    assert lc3.track_schritt(cc(104)) is None
    assert lc3.track_schritt(bytes([0x90, RECHTS, 127])) is None and lc3.track_schritt(bytes([0xB0, RECHTS])) is None
    assert lc3.track_schritt(cc(106)) is None, "Page is not Track"
    assert lc3.unbekannter_druck(cc(LINKS)) is None, "a known button is not logged as unknown"
    assert lc3.programm_schritt(cc(RECHTS)) is None


def test_display_names_the_synth_on_three_lines():
    m = lc3.track_anzeige(ANTWORT)
    assert m[0] == lc3.anzeige_konfig(lc3.ANZEIGE_OVERLAY, lc3.ANZEIGE_DREI_ZEILEN) and m[-1] == lc3.anzeige_konfig(lc3.ANZEIGE_OVERLAY, lc3.ANZEIGE_ZEIGEN)
    assert texte(m) == ["SYNTH 2/5", "Track 3", "synth-poly"]
    assert all(0x20 <= b <= 0x7E for n in m[1:4] for b in n[9:-1]), "ASCII only"
    long = lc3.track_anzeige({**ANTWORT, "name": "a very long track name indeed", "graph": None})
    assert texte(long)[1] == "a very long track "[:lc3.TEXT_MAX] and texte(long)[2] == ""
    assert texte(lc3.track_leer_anzeige()) == ["SYNTH", "NONE YET", "TOUCH ONE"]


def test_unknown_notes_and_program_changes_are_named():
    assert lc3.unbekannte_note(bytes([0x90, 60, 100])) == ("note", 1, 60)
    assert lc3.unbekannte_note(bytes([0x90, 60, 0])) is None
    assert lc3.unbekannte_note(bytes([0xC2, 7])) == ("program change", 3, 7)
    assert lc3.unbekannte_note(cc(13)) is None


def test_sende_track_posts_the_direction(monkeypatch):
    gesehen = {}

    class Antwort:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return json.dumps(ANTWORT).encode()

    def urlopen(req, timeout=None):
        gesehen["url"], gesehen["methode"], gesehen["daten"], gesehen["kopf"] = req.full_url, req.get_method(), json.loads(req.data), dict(req.header_items())
        return Antwort()

    monkeypatch.setattr(lc3.urllib.request, "urlopen", urlopen)
    assert lc3.sende_track(-1) == ANTWORT
    assert not [k for k in gesehen["kopf"] if k.lower() == "x-djk-quelle"], "no source header: the page server counts the device bridge as the human"
    assert gesehen["url"].endswith("/controller/fokus/schritt") and gesehen["methode"] == "POST" and gesehen["daten"] == {"richtung": -1}


# ---- the loop with a fed device ----
class FalschesGeraet:
    """Stands in for alsa_seq.Client: collects what is sent, returns what the test fed in."""
    letztes = None

    def __init__(self, name):
        self.gesendet, self.eingang, self.sperre = [], [], threading.Lock()
        FalschesGeraet.letztes = self

    def port_out(self, name):
        return "aus"

    def port_in(self, name):
        return "ein"

    def connect_to_state(self, port, geraet):
        return "ok"

    def connect_from(self, port, geraet):
        pass

    def send(self, port, daten):
        self.gesendet.append(bytes(daten))

    def receive(self):
        with self.sperre:
            aus, self.eingang = [(0, d) for d in self.eingang], []
        return aus

    def close(self):
        pass

    def fuettere(self, daten):
        with self.sperre:
            self.eingang.append(daten)


def lauf_starten(monkeypatch, track, fokus=lambda: FOKUS):
    monkeypatch.setattr(lc3.alsa_seq, "Client", FalschesGeraet)
    stop, log = threading.Event(), []
    t = threading.Thread(target=lc3.lauf, args=(stop, lambda *a: log.append(" ".join(str(x) for x in a))),
                         kwargs={"hole": lambda: LERNEN, "takt": 0.05, "schalte": lambda *a: None, "fokus": fokus, "track": track}, daemon=True)
    t.start()
    return stop, t, log


def warte(bedingung, frist=3.0):
    ende = time.monotonic() + frist
    while time.monotonic() < ende:
        if bedingung():
            return True
        time.sleep(0.01)
    return False


def beende(stop, t):
    stop.set()
    t.join(3)


def test_loop_press_steps_the_ring_and_names_the_synth(monkeypatch):
    monkeypatch.setattr(lc3, "TRACK_CC", (LINKS, RECHTS))
    schritte = []
    stop, t, log = lauf_starten(monkeypatch, lambda r: schritte.append(r) or ANTWORT)
    try:
        assert warte(lambda: FalschesGeraet.letztes is not None and lc3.daw_modus(True) in FalschesGeraet.letztes.gesendet), "DAW mode on first"
        dev = FalschesGeraet.letztes
        dev.fuettere(cc(RECHTS))
        assert warte(lambda: "SYNTH 2/5" in texte(dev.gesendet))
        dev.fuettere(cc(LINKS))
        assert warte(lambda: len(schritte) == 2)
    finally:
        beende(stop, t)
    assert schritte == [1, -1]
    assert "Track 3" in texte(dev.gesendet) and "synth-poly" in texte(dev.gesendet)
    assert not [z for z in log if "unknown" in z], log


def test_loop_the_program_of_the_new_synth_waits_for_the_name(monkeypatch):
    monkeypatch.setattr(lc3, "TRACK_CC", (LINKS, RECHTS))
    monkeypatch.setattr(lc3, "TRACK_ANZEIGE_S", 0.6)
    stop, t, log = lauf_starten(monkeypatch, lambda r: ANTWORT)
    try:
        assert warte(lambda: FalschesGeraet.letztes is not None and "PROGRAM 1/4" in texte(FalschesGeraet.letztes.gesendet)), "the program of the synth in front is shown at first"
        dev = FalschesGeraet.letztes
        dev.gesendet.clear()
        # another synth, another program: it must not push the synth name off the display at once
        monkeypatch.setitem(FOKUS["plaetze"][0], "programm", {"nr": 1, "von": 3, "name": "NEW"})
        dev.fuettere(cc(RECHTS))
        assert warte(lambda: "SYNTH 2/5" in texte(dev.gesendet))
        vorher = len(texte(dev.gesendet))
        time.sleep(0.3)
        assert "PROGRAM 1/3" not in texte(dev.gesendet), "within the time the name is up"
        assert warte(lambda: "PROGRAM 1/3" in texte(dev.gesendet)), "then the program of the new synth follows"
        assert texte(dev.gesendet).index("PROGRAM 1/3") > vorher - 1
    finally:
        beende(stop, t)


def test_loop_the_same_program_is_put_up_again_after_the_name(monkeypatch):
    """Two synths with the same program (number, count, name): the program overlay must still replace the synth name, not stay away because nothing changed."""
    monkeypatch.setattr(lc3, "TRACK_CC", (LINKS, RECHTS))
    monkeypatch.setattr(lc3, "TRACK_ANZEIGE_S", 0.4)
    stop, t, log = lauf_starten(monkeypatch, lambda r: ANTWORT)
    try:
        assert warte(lambda: FalschesGeraet.letztes is not None and "PROGRAM 1/4" in texte(FalschesGeraet.letztes.gesendet))
        dev = FalschesGeraet.letztes
        dev.gesendet.clear()
        dev.fuettere(cc(RECHTS))   # the program of the focus does not change
        assert warte(lambda: "SYNTH 2/5" in texte(dev.gesendet))
        assert "PROGRAM 1/4" not in texte(dev.gesendet), "within the time the name is up"
        assert warte(lambda: "PROGRAM 1/4" in texte(dev.gesendet)), "then the program overlay follows although it is the same"
    finally:
        beende(stop, t)


def test_loop_empty_ring_shows_it_and_a_failed_call_is_logged_not_fatal(monkeypatch):
    monkeypatch.setattr(lc3, "TRACK_CC", (LINKS, RECHTS))
    antworten = [urllib.error.HTTPError("http://x", 409, "conflict", {}, None), OSError("page server away"), ANTWORT]

    def track(r):
        a = antworten.pop(0)
        if isinstance(a, Exception):
            raise a
        return a

    stop, t, log = lauf_starten(monkeypatch, track)
    try:
        assert warte(lambda: FalschesGeraet.letztes is not None and lc3.daw_modus(True) in FalschesGeraet.letztes.gesendet)
        dev = FalschesGeraet.letztes
        dev.fuettere(cc(RECHTS))
        assert warte(lambda: "NONE YET" in texte(dev.gesendet))
        dev.fuettere(cc(RECHTS))
        assert warte(lambda: any("track step not sent" in z for z in log))
        dev.fuettere(cc(LINKS))
        assert warte(lambda: "SYNTH 2/5" in texte(dev.gesendet)), "the loop went on"
    finally:
        beende(stop, t)


def test_loop_without_measured_ccs_a_track_press_is_only_logged(monkeypatch):
    schritte = []
    stop, t, log = lauf_starten(monkeypatch, lambda r: schritte.append(r) or ANTWORT)
    try:
        assert warte(lambda: FalschesGeraet.letztes is not None and lc3.daw_modus(True) in FalschesGeraet.letztes.gesendet)
        dev = FalschesGeraet.letztes
        dev.fuettere(cc(104))
        dev.fuettere(bytes([0x90, 61, 100]))
        assert warte(lambda: len(log) >= 3)
    finally:
        beende(stop, t)
    assert schritte == []
    assert any("CC 104" in z for z in log) and any("note" in z and "61" in z for z in log), log
