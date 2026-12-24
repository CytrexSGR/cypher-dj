# mk2_knoepfe.py: the eight knobs of the Maschine MK2 in groove mode, on the sound of the selected track (pure: the netz object does the I/O).
# The page server says which knobs a page holds (GET /maschine/knoepfe, names, values and printed texts); the box asks for it through `lage.knopf_wunsch`.
# A turn is relative to the value shown, so nothing jumps. While the hand turns, the value goes out as POST /maschine/live (at most one per knob and LIVE_S, the
# last value wins); once it has rested RUHE_S the grip is stored once with POST /maschine/knopf: one project write, one undo step, the number of writes of a grip
# on a Launch Control 3. After that the knob follows the server again (page, agent, other controllers). A grip ends without being stored when another hand set
# the knob meanwhile, or when another track or graph stands where it was (`track_key`, the server refuses its writes).
import threading

SEITEN_MAX = 8            # one key above the displays per page
GROB, FEIN = 0.02, 0.0025  # value per detent of 40 encoder counts (25 a turn); FEIN with SHIFT held
STUFE_RASTEN = 3          # detents per stage of a knob with up to STUFEN_WENIGE stages; more stages: one each
STUFEN_WENIGE = 16
LIVE_S = 0.03
RUHE_S = 0.4              # as long as the page server waits for a controller grip to rest (zurueck.ts RUHE_MS)
FOLGEN_S = 0.6            # a knob left alone this long, with its writes answered, shows the server value again
RAND_S = 0.1              # an answer asked this long after a write was done knows about it


class Griff:
    def __init__(self, wert, track):
        self.wert = wert
        self.track = track       # the track_key of the answer the knob was read from: the server refuses the write for any other one
        self.gedreht = 0.0
        self.gesendet = -1.0
        self.offen = False       # a live write is due
        self.fliegt = False      # a write is on its way
        self.speichern = False   # the grip is not stored yet
        self.fertig = None       # tick time at which the last write was answered


class Drehknoepfe:
    def __init__(self, netz, log, sender):
        self.netz, self.log, self.sender = netz, log, sender
        self.seite = 0           # the wished page; a track with fewer pages shows its last one
        self.ziel = None         # (platz, spur, slot) the knobs are on
        self.jetzt = 0.0
        self.antwort = None      # (key, page answer, time it was asked) of the netz
        self.bekannt = {}        # (platz, spur) -> pages of that track as last answered: the page keys do not blink while a page is read
        self.griffe = {}         # (platz, spur, slot, param) -> Griff
        self.rasten = {}         # knob index -> ((track, param), detents collected for the next stage)
        self.lock = threading.RLock()   # turns come on the reader thread, the writes go from the box thread

    # -- state ----------------------------------------------------------------------------------------------------
    def _schluessel(self):
        return None if self.ziel is None else (*self.ziel, self.seite)

    def _wunsch(self):
        wunsch = getattr(self.netz.lage, "knopf_wunsch", None) if hasattr(self.netz, "lage") else None
        if wunsch is not None:
            eilig = any(self.jetzt - g.gedreht < FOLGEN_S for g in self.griffe.values())
            wunsch(self._schluessel(), eilig)

    def _daten(self):
        """The page answer for the wished track, pattern and page, else None."""
        a = self.antwort
        return a[1] if a is not None and a[0] == self._schluessel() and a[1] else None

    def stelle(self, ziel, antwort):
        """The target (platz, spur, slot) or None, and the answer the netz holds."""
        with self.lock:
            self.ziel, self.antwort = ziel, antwort
            d = self._daten()
            if d is not None:
                self.bekannt[ziel[:2]] = min(SEITEN_MAX, d.get("seiten") or 0)
            self._wunsch()

    def seiten(self):
        return 0 if self.ziel is None else self.bekannt.get(self.ziel[:2], 0)

    def gezeigt(self):
        d = self._daten()
        return (d.get("seite") or 0) if d else max(0, min(self.seite, self.seiten() - 1))

    def waehle_seite(self, k):
        """Page k (0..7) if the track has it."""
        with self.lock:
            if k < self.seiten():
                self.seite = k
                self.rasten = {}
                self._wunsch()

    def _wert(self, param, sonst, track):
        g = self.griffe.get((*self.ziel, param))
        return sonst if g is None or g.track != track else g.wert

    def sicht(self):
        """{seite, seiten, titel, knoepfe: [8 x None | knob with the value of the hand]} for the displays, or None before the first answer."""
        with self.lock:
            d = self._daten()
            if d is None:
                return None
            track = d.get("track_key")
            knoepfe = [None if k is None else {**k, "wert": self._wert(k["param"], k["wert"], track)} for k in d.get("knoepfe") or [None] * 8]
            return {"seite": d.get("seite") or 0, "seiten": d.get("seiten") or 0, "titel": d.get("titel") or "", "knoepfe": knoepfe}

    # -- input ----------------------------------------------------------------------------------------------------
    def drehen(self, index, delta, fein, jetzt):
        with self.lock:
            d = self._daten()
            knoepfe = (d or {}).get("knoepfe") or []
            k = knoepfe[index] if index < len(knoepfe) else None
            if k is None or not delta:
                return
            param, stufen, track = k["param"], k.get("stufen") or 0, d.get("track_key")
            alt = self._wert(param, k["wert"], track)
            if stufen >= 2:
                vorher, summe = self.rasten.get(index, ((track, param), 0))
                if vorher != (track, param) or summe * delta < 0:
                    summe = 0
                summe += delta
                je = STUFE_RASTEN if stufen <= STUFEN_WENIGE else 1
                schritte = int(summe / je)
                self.rasten[index] = ((track, param), summe - schritte * je)
                if not schritte:
                    return
                neu = max(0, min(stufen - 1, round(alt * (stufen - 1)) + schritte)) / (stufen - 1)
            else:
                neu = round(max(0.0, min(1.0, alt + delta * (FEIN if fein else GROB))), 4)
            if neu == alt:
                return
            g = self.griffe.get((*self.ziel, param))
            if g is None or g.track != track:
                g = self.griffe[(*self.ziel, param)] = Griff(alt, track)
            g.wert, g.gedreht, g.offen, g.speichern = neu, jetzt, True, True
            self._wunsch()

    # -- output ---------------------------------------------------------------------------------------------------
    def _schreibe(self, g, pfad, body):
        g.fliegt = True

        def tu():
            try:
                self.netz.post(pfad, body)
            except Exception as e:
                self.log("MK2: knob not written", pfad, body, e)   # never retried
                if pfad == "/maschine/live":
                    g.speichern = False                            # what does not sound is not stored
            finally:
                g.fertig = self.jetzt
                g.fliegt = False
        self.sender(tu)

    def _live(self, schluessel, g):
        platz, spur, _slot, param = schluessel
        g.offen, g.gesendet = False, self.jetzt
        self._schreibe(g, "/maschine/live", {"platz": platz, "spur": spur, "param": param, "wert": g.wert, "track_key": g.track})

    def _speichere(self, schluessel, g):
        platz, spur, slot, param = schluessel
        g.speichern = False
        self._schreibe(g, "/maschine/knopf", {"platz": platz, "spur": spur, "slot": slot, "param": param, "wert": g.wert, "track_key": g.track})

    def _ueberholt(self, schluessel, g):
        """True when the answer the netz holds shows that the grip is over: another track or graph stands there, or, in an answer asked after the last write
        was done and about the grip's own pattern, the knob has another value (page, agent, another controller)."""
        a, (platz, spur, slot, param) = self.antwort, schluessel
        if a is None or not a[1] or a[0][:3] != (platz, spur, slot):
            return False
        d, gefragt = a[1], a[2]
        if d.get("track_key") != g.track:
            return True
        if g.offen or g.fliegt or g.fertig is None or gefragt < g.fertig + RAND_S or d.get("zelle") not in (None, 0, slot):
            return False
        return any(k is not None and k["param"] == param and abs(k["wert"] - g.wert) > 1e-6 for k in d.get("knoepfe") or [])

    def tick(self, jetzt):
        """Sends what is due: live values, stored grips; forgets the grips that are overtaken or that the server has taken over."""
        with self.lock:
            self.jetzt = jetzt
            gefragt = self.antwort[2] if self.antwort is not None else None
            for schluessel, g in list(self.griffe.items()):
                if self._ueberholt(schluessel, g):
                    del self.griffe[schluessel]
                    continue
                if g.fliegt:
                    continue
                if g.offen:
                    if jetzt - g.gesendet >= LIVE_S:
                        self._live(schluessel, g)
                elif g.speichern:
                    if jetzt - g.gedreht >= RUHE_S:
                        self._speichere(schluessel, g)
                elif jetzt - g.gedreht >= FOLGEN_S and gefragt is not None and g.fertig is not None and gefragt >= g.fertig + RAND_S:
                    del self.griffe[schluessel]
            self._wunsch()

    def schliessen(self):
        """Stores the grips that have not rested yet."""
        with self.lock:
            for schluessel, g in list(self.griffe.items()):
                if g.offen:
                    self._live(schluessel, g)
                if g.speichern:
                    self._speichere(schluessel, g)
