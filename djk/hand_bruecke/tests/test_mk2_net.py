# Tests of mk2_netz (page-server reads, ordered note sender, clock) against a stdlib http.server on an ephemeral port.
import json
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import mk2_net as mk2_netz  # noqa: E402


class Server:
    def __init__(self):
        self.posts, self.gets, self.antworten = [], [], {}
        outer = self

        class H(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *a):
                pass

            def _senden(self, j, code=200):
                b = json.dumps(j).encode()
                self.send_response(code)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(b)))
                self.end_headers()
                self.wfile.write(b)

            def do_GET(self):
                outer.gets.append((self.path, self.headers.get("x-djk-quelle")))
                a = outer.antworten.get(self.path.split("?")[0] + ("?nur=rev" if "nur=rev" in self.path else ""))
                self._senden(a() if callable(a) else a)

            def do_POST(self):
                n = int(self.headers.get("content-length") or 0)
                outer.posts.append((self.path, json.loads(self.rfile.read(n)), self.headers.get("x-djk-quelle")))
                self._senden({"ok": True})

        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.basis = f"http://127.0.0.1:{self.srv.server_address[1]}"
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def zu(self):
        self.srv.shutdown()
        self.srv.server_close()


def warte(bed, sek=3.0):
    ende = time.monotonic() + sek
    while time.monotonic() < ende and not bed():
        time.sleep(0.01)
    return bed()


def test_notes_arrive_in_order_with_the_source_header():
    s = Server()
    n = mk2_netz.Netz(s.basis, log=lambda *a: None)
    try:
        n.note(2, 1, 60, 90)
        n.note(2, 1, 60, 0)
        n.note(2, 5, 36, 127)
        assert warte(lambda: len(s.posts) == 3)
        assert [p[0] for p in s.posts] == ["/maschine/note"] * 3
        assert [(p[1]["platz"], p[1]["spur"], p[1]["ton"], p[1]["vel"]) for p in s.posts] == [(2, 1, 60, 90), (2, 1, 60, 0), (2, 5, 36, 127)]
        assert all(p[2] == "andreas" for p in s.posts)
    finally:
        n.schliessen()
        s.zu()


def test_note_sender_reconnects_once_after_a_broken_connection():
    s = Server()
    meldungen = []
    n = mk2_netz.Netz(s.basis, log=lambda *a: meldungen.append(a))
    try:
        n.note(1, 1, 60, 10)
        assert warte(lambda: len(s.posts) == 1)
        n._verbindung.sock.close()   # the persistent connection breaks between two notes
        n.note(1, 1, 60, 0)
        assert warte(lambda: len(s.posts) == 2)
    finally:
        n.schliessen()
        s.zu()


def test_note_to_a_dead_server_is_logged_and_dropped():
    s = Server()
    basis = s.basis
    s.zu()   # nothing listens on this port any more
    meldungen = []
    n = mk2_netz.Netz(basis, log=lambda *a: meldungen.append(a))
    try:
        n.note(1, 1, 60, 20)
        assert warte(lambda: len(meldungen) >= 1)
        n.note(1, 1, 60, 0)
        assert warte(lambda: len(meldungen) >= 2)
        assert n._faden.is_alive()
    finally:
        n.schliessen()


def test_post_returns_json_and_raises_on_failure():
    s = Server()
    n = mk2_netz.Netz(s.basis, log=lambda *a: None)
    try:
        assert n.post("/maschine/schritt", {"platz": 1}) == {"ok": True}
        assert s.posts[-1][0] == "/maschine/schritt" and s.posts[-1][2] == "andreas"
    finally:
        n.schliessen()
        s.zu()
    try:
        n.post("/maschine/schritt", {})
        assert False, "must raise"
    except Exception:
        pass


def test_lage_reads_the_wished_knob_page_at_once_then_at_its_pace():
    s = Server()
    s.antworten["/maschine/knoepfe"] = {"seiten": 2, "knoepfe": []}
    n = mk2_netz.Netz(s.basis, log=lambda *a: None)
    try:
        lage = mk2_netz.Lage(n)
        gelesen = lambda: [g[0] for g in s.gets if g[0].startswith("/maschine/knoepfe")]   # noqa: E731
        lage.schritt(10.0)
        assert gelesen() == [] and lage.sicht()["knoepfe"] is None          # nothing wished
        lage.knopf_wunsch((2, 3, 1, 0))
        lage.schritt(10.01)
        assert gelesen() == ["/maschine/knoepfe?platz=2&spur=3&slot=1&seite=0"]
        key, antwort, zeit = lage.sicht()["knoepfe"]
        assert key == (2, 3, 1, 0) and antwort["seiten"] == 2 and zeit == 10.01
        lage.schritt(10.1)
        assert len(gelesen()) == 1                                          # every 0.25 s
        lage.knopf_wunsch((2, 3, 1, 0), True)
        lage.schritt(10.11)
        assert len(gelesen()) == 2                                          # faster while a knob turns
        lage.knopf_wunsch((2, 3, 1, 1), True)
        lage.schritt(10.12)
        assert gelesen()[-1].endswith("seite=1")                            # another page: at once
        s.zu()
        lage.schritt(11.0)
        assert lage.sicht()["knoepfe"][1] is None                           # no knobs rather than old ones
    finally:
        n.schliessen()


def test_uhr_extrapolates_and_goes_stale():
    u = mk2_netz.Uhr()
    assert u.beat(100.0) is None
    u.ereignis({"beat": 8, "bpm": 120}, 100.0)
    assert u.beat(100.0) == 8
    assert abs(u.beat(101.0) - 10.0) < 1e-9   # 120 bpm = 2 beats per second (the plan's "9" is a slip: 8 + 2 * 1)
    assert u.beat(103.0) is None


def test_uhr_strom_takes_only_uhr_events():
    class Strom(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_GET(self):
            self.send_response(200)
            self.send_header("content-type", "text/event-stream")
            self.end_headers()
            for ev in ({"a": "/zustand/arr", "f": {"projekt_beat": 99}}, {"a": "/uhr", "f": {"beat": 4.5, "bpm": 100}}):
                self.wfile.write(b"data:" + json.dumps(ev).encode() + b"\n\n")
            self.wfile.flush()
            time.sleep(0.3)

    srv = ThreadingHTTPServer(("127.0.0.1", 0), Strom)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    stop = threading.Event()
    u = mk2_netz.Uhr()
    th = threading.Thread(target=u.strom, args=(stop, f"http://127.0.0.1:{srv.server_address[1]}"), daemon=True)
    th.start()
    try:
        assert warte(lambda: u.beat(time.monotonic()) is not None)
        assert 4.5 <= u.beat(time.monotonic()) < 5.0
    finally:
        stop.set()
        srv.shutdown()
        srv.server_close()


def test_lage_fetches_the_project_again_only_when_the_rev_changes():
    s = Server()
    rev = {"v": 1}
    s.antworten["/maschine/stand"] = {"1": None, "2": {"typ": "takt16", "spuren": [{"spur_id": "a"}]}, "3": None, "4": None}
    s.antworten["/controller/fokus"] = {"fokus": {"spur_id": "a"}, "plaetze": [], "tasten": {}}
    s.antworten["/proj/aktuell?nur=rev"] = lambda: {"slug": "p", "rev": rev["v"]}
    s.antworten["/proj/aktuell"] = lambda: {"projekt": {"rev": rev["v"]}}
    n = mk2_netz.Netz(s.basis, log=lambda *a: None)
    try:
        lage = mk2_netz.Lage(n)
        assert lage.sicht()["stand"] is None
        lage.schritt(0.0)
        lage.schritt(1.0)
        assert [g[0] for g in s.gets].count("/proj/aktuell") == 1
        sicht = lage.sicht()
        assert sicht["fokus_spur_id"] == "a" and sicht["stand"]["2"]["typ"] == "takt16" and sicht["projekt"]["rev"] == 1
        assert sicht["slug"] == "p"   # which project the stand belongs to (the SOLO memory is kept per project)
        rev["v"] = 2
        lage.schritt(2.0)
        assert [g[0] for g in s.gets].count("/proj/aktuell") == 2
        assert lage.sicht()["projekt"]["rev"] == 2
        assert all(g[1] == "andreas" for g in s.gets)
        # a failed poll keeps the last good values
        s.antworten["/maschine/stand"] = lambda: (_ for _ in ()).throw(RuntimeError)
        s.zu()
        lage.schritt(3.0)
        assert lage.sicht()["stand"]["2"]["typ"] == "takt16"
    finally:
        n.schliessen()


def test_lage_project_feeds_noten_schritte_in_the_real_answer_shape():
    """/proj/aktuell answers {slug, projekt: {spuren}, ...}; the box must find the notes through the Lage."""
    import mk2_box
    s = Server()
    s.antworten["/maschine/stand"] = lambda: {}
    s.antworten["/maschine/fokus"] = lambda: {}
    s.antworten["/proj/aktuell?nur=rev"] = lambda: {"slug": "p", "rev": 1}
    s.antworten["/proj/aktuell"] = lambda: {"slug": "p", "kern": {}, "projekt": {"rev": 1, "spuren": [
        {"id": "s1", "mzellen": [{"noten": [{"beat": 0.75, "ton": 60, "vel": 100, "laenge": 0.25}]}]}]}}
    n = mk2_netz.Netz(s.basis, log=lambda *a: None)
    try:
        lage = mk2_netz.Lage(n)
        lage.schritt(0.0)
        assert mk2_box.noten_schritte(lage.sicht()["projekt"], "s1", 1) == {3}
    finally:
        n.schliessen()
        s.zu()
