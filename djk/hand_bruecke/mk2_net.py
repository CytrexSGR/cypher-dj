# mk2_net.py: page-server side of the MK2 groovebox bridge. Reads (stand, focus, project), the ordered note sender and the clock.
# All requests carry `x-djk-quelle: andreas` (the hand on the device). No USB in here; tests run it against a stdlib server.
import http.client
import json
import queue
import threading
import time
import urllib.parse
import urllib.request
from page_url import SEITE  # CYPHERDJ_SEITE, else the page of CYPHERDJ_INSTANZ, else the production page

QUELLE = {"x-djk-quelle": "andreas"}
POST_TIMEOUT = 1.0
STALE = 2.0   # seconds after which the last /uhr event no longer counts


class Netz:
    def __init__(self, basis=SEITE, log=None):
        self.basis = basis.rstrip("/")
        self.log = log or (lambda *a: None)
        u = urllib.parse.urlsplit(self.basis)
        self._host, self._port = u.hostname, u.port or 80
        self._verbindung = http.client.HTTPConnection(self._host, self._port, timeout=POST_TIMEOUT)
        self._q = queue.Queue()
        self._ende = threading.Event()
        self.uhr = Uhr()
        self.lage = Lage(self)
        self._faden = threading.Thread(target=self._sender, daemon=True)
        self._faden.start()

    # -- reads -----------------------------------------------------------------------------------------------------
    def _get(self, pfad, timeout=0.5):
        req = urllib.request.Request(self.basis + pfad, headers=QUELLE)
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read() or b"null")

    def stand(self):
        return self._get("/maschine/stand")

    def fokus(self):
        return self._get("/controller/fokus")

    def rev(self):
        return self._get("/proj/aktuell?nur=rev")

    def projekt(self):
        return self._get("/proj/aktuell")

    def knoepfe(self, platz, spur, slot, seite):
        """One page of knobs of a machine track: names, values, printed texts."""
        return self._get(f"/maschine/knoepfe?platz={platz}&spur={spur}&slot={slot}&seite={seite}")

    # -- writes ----------------------------------------------------------------------------------------------------
    def post(self, pfad, body):
        """Synchronous POST with a short timeout; returns the JSON answer, raises on a transport error or an HTTP error status."""
        req = urllib.request.Request(self.basis + pfad, data=json.dumps(body).encode(), method="POST",
                                     headers={"content-type": "application/json", **QUELLE})
        with urllib.request.urlopen(req, timeout=POST_TIMEOUT) as r:
            return json.loads(r.read() or b"{}")

    def note(self, platz, spur, ton, vel):
        """Queue one note for /maschine/note; the sender thread posts them in order."""
        self._q.put((platz, spur, ton, vel))

    def _senden(self, daten):
        self._verbindung.request("POST", "/maschine/note", body=daten, headers={"content-type": "application/json", **QUELLE})
        r = self._verbindung.getresponse()
        r.read()
        if r.status >= 400:
            raise OSError(f"HTTP {r.status}")

    def _sender(self):
        while not self._ende.is_set():
            try:
                platz, spur, ton, vel = self._q.get(timeout=0.2)
            except queue.Empty:
                continue
            daten = json.dumps({"platz": platz, "spur": spur, "ton": ton, "vel": vel}).encode()
            try:
                try:
                    self._senden(daten)
                except (http.client.HTTPException, ConnectionError, OSError):
                    self._verbindung.close()   # broken persistent connection: reconnect once
                    self._senden(daten)
            except Exception as e:
                self.log("MK2: note not sent", platz, spur, ton, vel, e)
                self._verbindung.close()

    def schliessen(self):
        self._ende.set()
        self._faden.join(1.0)
        self._verbindung.close()


class Uhr:
    """The project clock from `/uhr` events: beat and tempo of the last event, extrapolated; None before the first or when stale."""

    def __init__(self):
        self.letzte = None

    def ereignis(self, f, t):
        self.letzte = (float(f.get("beat") or 0), float(f.get("bpm") or 0), t)

    def beat(self, jetzt):
        z = self.letzte
        if z is None or jetzt - z[2] > STALE:
            return None
        return z[0] + (jetzt - z[2]) * z[1] / 60.0

    def strom(self, stop, basis=SEITE):
        while not stop.is_set():
            try:
                req = urllib.request.Request(basis + "/strom", headers=QUELLE)
                with urllib.request.urlopen(req, timeout=10) as r:
                    for zeile in r:
                        if stop.is_set():
                            return
                        if not zeile.startswith(b"data:"):
                            continue
                        try:
                            ev = json.loads(zeile[5:])
                        except ValueError:
                            continue
                        if ev.get("a") == "/uhr":
                            self.ereignis(ev.get("f") or {}, time.monotonic())
            except Exception:
                stop.wait(2)


KNOPF_S, KNOPF_EILIG_S = 0.25, 0.08   # the knob page is read this often; while a knob turns, its printed value follows faster


class Lage:
    """Snapshot of what the box needs: /maschine/stand every 0.25 s, the focus every 1 s, the project when its rev changed, and the knob page the box
    wishes for (`knopf_wunsch`)."""

    def __init__(self, netz):
        self.netz = netz
        self._lock = threading.Lock()
        self._stand = self._fokus_spur = self._projekt = None
        self._rev = None
        self._naechst_stand = self._naechst_fokus = 0.0
        self._wunsch, self._eilig = None, False
        self._knoepfe = None      # (wished key, answer or None, time it was asked)
        self._knopf_gefragt = 0.0

    def knopf_wunsch(self, key, eilig=False):
        """(platz, spur, slot, seite) whose knobs are wanted, or None."""
        with self._lock:
            self._wunsch, self._eilig = key, eilig

    def sicht(self):
        with self._lock:
            return {"stand": self._stand, "fokus_spur_id": self._fokus_spur, "projekt": self._projekt, "knoepfe": self._knoepfe}

    def _knopf_schritt(self, jetzt):
        with self._lock:
            key, eilig, alt = self._wunsch, self._eilig, self._knoepfe
        if key is None or (alt is not None and alt[0] == key and jetzt - self._knopf_gefragt < (KNOPF_EILIG_S if eilig else KNOPF_S)):
            return
        self._knopf_gefragt = jetzt
        try:
            antwort = self.netz.knoepfe(*key)
        except Exception:
            antwort = None   # no knobs rather than old ones
        with self._lock:
            self._knoepfe = (key, antwort, jetzt)

    def schritt(self, jetzt):
        """One pass of the poll loop at time `jetzt`; every read that fails keeps its old value."""
        self._knopf_schritt(jetzt)
        if jetzt >= self._naechst_stand:
            self._naechst_stand = jetzt + 0.25
            try:
                st = self.netz.stand()
                with self._lock:
                    self._stand = st
            except Exception:
                pass
            try:
                r = self.netz.rev() or {}
                marke = (r.get("slug"), r.get("rev"))
                if marke != self._rev:
                    p = self.netz.projekt()   # {slug, projekt: {...}, kern, ...}: the box reads the inner project
                    with self._lock:
                        self._projekt = (p or {}).get("projekt")
                    self._rev = marke
            except Exception:
                pass
        if jetzt >= self._naechst_fokus:
            self._naechst_fokus = jetzt + 1.0
            try:
                f = (self.netz.fokus() or {}).get("fokus") or {}
                with self._lock:
                    self._fokus_spur = f.get("spur_id")
            except Exception:
                pass

    def schleife(self, stop):
        while not stop.is_set():
            self.schritt(time.monotonic())
            stop.wait(0.04)
