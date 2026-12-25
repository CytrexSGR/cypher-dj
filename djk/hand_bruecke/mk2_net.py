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
AUS_FRIST = 60.0   # seconds a note off that did not arrive is tried again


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
        self._offen = {}              # (platz, spur, ton) -> (off not yet delivered, give up at)
        self._naechster_versuch = 0.0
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

    def pads(self, platz):
        """How the pads of each track of the machine on `platz` are laid out."""
        return self._get(f"/maschine/pads?platz={platz}")

    def harmonie(self):
        return self._get("/harmonie")

    # -- writes ----------------------------------------------------------------------------------------------------
    def post(self, pfad, body, timeout=POST_TIMEOUT):
        """Synchronous POST with a short timeout; returns the JSON answer, raises on a transport error or an HTTP error status."""
        req = urllib.request.Request(self.basis + pfad, data=json.dumps(body).encode(), method="POST",
                                     headers={"content-type": "application/json", **QUELLE})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read() or b"{}")

    def note(self, platz, spur, ton, vel, repeat=None):
        """Queue one note for /maschine/note; the sender thread posts them in order. `repeat` = the spacing of a roll in beats, 0 ends it."""
        self._q.put((platz, spur, ton, vel) if repeat is None else (platz, spur, ton, vel, repeat))

    def _senden(self, daten):
        self._verbindung.request("POST", "/maschine/note", body=daten, headers={"content-type": "application/json", **QUELLE})
        r = self._verbindung.getresponse()
        r.read()
        if r.status >= 400:
            raise OSError(f"HTTP {r.status}")

    def _einmal(self, item):
        """One note to the server; True when it arrived. A broken persistent connection is opened anew once."""
        felder = dict(zip(("platz", "spur", "ton", "vel", "repeat"), item))
        daten = json.dumps(felder).encode()
        try:
            try:
                self._senden(daten)
            except (http.client.HTTPException, ConnectionError, OSError):
                self._verbindung.close()   # broken persistent connection: reconnect once
                self._senden(daten)
            return True
        except Exception as e:
            self.log("MK2: note not sent", *item, e)
            self._verbindung.close()
            return False

    def _schicke(self, item):
        """A lost note on stays lost (it would sound late); a lost off is tried again until it arrives, so no key hangs after a restart of the page."""
        schluessel = item[:3]
        aus = item[3] == 0 or item[4:] == (0,)
        if self._einmal(item):
            self._offen.pop(schluessel, None)
        elif aus:
            self._offen[schluessel] = (item, time.monotonic() + AUS_FRIST)

    def _nachholen(self):
        jetzt = time.monotonic()
        if not self._offen or jetzt < self._naechster_versuch:
            return
        self._naechster_versuch = jetzt + 1.0
        for schluessel, (item, bis) in list(self._offen.items()):
            if self._einmal(item) or jetzt > bis:
                self._offen.pop(schluessel, None)

    def _sender(self):
        while True:
            try:
                item = self._q.get(timeout=0.05 if self._ende.is_set() else 0.2)
            except queue.Empty:
                if self._ende.is_set():   # everything queued is out: the offs of a closing box arrive
                    return
                self._nachholen()
                continue
            self._schicke(item)

    def schliessen(self):
        self._ende.set()
        self._faden.join(2.0)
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

    def bpm(self, jetzt):
        z = self.letzte
        return None if z is None or jetzt - z[2] > STALE or z[1] <= 0 else z[1]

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
        self._rev = self._slug = None
        self._naechst_stand = self._naechst_fokus = 0.0
        self._wunsch, self._eilig = None, False
        self._knoepfe = None      # (wished key, answer or None, time it was asked)
        self._knopf_gefragt = 0.0
        self._pads_platz = None
        self._pads = None          # (platz, answer of /maschine/pads)
        self._harmonie = None
        self._naechst_pads = 0.0

    def pads_wunsch(self, platz):
        """The machine place whose pad layouts are wanted."""
        with self._lock:
            if platz != self._pads_platz:
                self._pads_platz, self._naechst_pads = platz, 0.0

    def _pads_schritt(self, jetzt):
        """The layouts follow the tracks of the place (and the slice mode of a TAKT voice); the key follows the harmony lane."""
        with self._lock:
            platz, faellig = self._pads_platz, jetzt >= self._naechst_pads
        if platz is None or not faellig:
            return
        self._naechst_pads = jetzt + 1.0
        try:
            antwort = self.netz.pads(platz)
        except Exception:
            antwort = None
        try:
            harmonie = self.netz.harmonie()
        except Exception:
            harmonie = None
        with self._lock:
            if antwort is not None:
                self._pads = (platz, antwort)
            self._harmonie = harmonie

    def knopf_wunsch(self, key, eilig=False):
        """(platz, spur, slot, seite) whose knobs are wanted, or None."""
        with self._lock:
            self._wunsch, self._eilig = key, eilig

    def sicht(self):
        with self._lock:
            return {"stand": self._stand, "fokus_spur_id": self._fokus_spur, "projekt": self._projekt, "knoepfe": self._knoepfe,
                    "pads": self._pads, "harmonie": self._harmonie, "slug": self._slug}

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
                with self._lock:
                    self._slug = r.get("slug")
                marke = (r.get("slug"), r.get("rev"))
                if marke != self._rev:
                    p = self.netz.projekt()   # {slug, projekt: {...}, kern, ...}: the box reads the inner project
                    with self._lock:
                        self._projekt = (p or {}).get("projekt")
                        self._naechst_pads = 0.0
                    self._rev = marke
            except Exception:
                pass
        self._pads_schritt(jetzt)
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
