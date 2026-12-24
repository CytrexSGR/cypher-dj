# loopdeck_page.py: loop player requests of the desk through the page server (POST /loopdeck/*, a track as `track`) and the player of
# GET /loopdeck/stand (`player`), polled at 4 Hz while an S8 side shows the loops view or the Launchpad shows the loop grid. Which half of the
# player a side shows is view state of the bridge (LoopSicht.haelfte), not an address. Own thread like deck_page.py so the USB and MIDI loops
# never wait. No device.
import collections
import json
import threading
import time

import deck_page as deck_seite
import s8_loopdeck

POLL_S = 0.25  # 4 Hz
TICK_S = 1.0 / 60  # the throttle of the faders and knobs is checked this often
LOG_S = 5.0  # one log line per reason and this many seconds
LADEN_S = 10.0  # timeout of /loopdeck/laden (loading takes long); never retried
REC_BEATS = 16  # CAPTURE records 4 bars, from the next 4-bar line of the clock
KEIN_DECK = ("projekt_offen", "kein_loopdeck")  # answers of the server that mean: there is no loop player to address


def _grund(r=None, e=None):
    """Reason of a refusal: `grund` of an answer {ok:false, grund} or of the JSON body of an HTTP error; else None."""
    if r is not None:
        return None if r.get("ok", True) else r.get("grund") or "unknown"
    try:
        return json.loads(e.read().decode(errors="replace")).get("grund")
    except Exception:
        return None


class LoopdeckSeite:
    def __init__(self, log, ansicht, anfrage=None, starte=True, sichten=None):
        """`ansicht` is the bridge's {side: view name} dict; `anfrage(pfad, body=None)` is the HTTP call (injectable); `sichten` the bridge's
        {side: LoopSicht} (the half a side shows; without it left is the first half, right the second)."""
        self.log = log
        self.ansicht = ansicht
        self.anfrage = anfrage or deck_seite._anfrage
        self.starte = starte
        self.sichten = sichten
        self.player = None               # `player` of /loopdeck/stand: {group_id, raster, tracks: [...]}; None without a live project
        self.launchpad = False           # the Launchpad shows the loop grid (it needs the poll too)
        self.raster = None               # grid asked for by an encoder, until the post is answered and a poll shows it
        self.mute = {}                   # track -> mute asked for by a button, the same
        self.streifen = {}               # (track, "eq"/"send", key) -> kill / send close asked for by SHIFT + on, the same
        self.takt = None                 # (beat, bpm, monotonic time) of the last poll, for the display's progress bars
        self.drossel = s8_loopdeck.Drossel()
        self.abgelehnt = None            # (screen line, monotonic time) of the last recording the server did not take
        self.capture_orders = {}         # place -> id of the recording of fixed length CAPTURE ordered there (only that one it cancels)
        self._fehler = 0
        self._cv = threading.Condition()
        self._eilig = collections.deque()      # pad starts/stops, scenes, slices, mutes, grid, capture: in order, never merged
        self._regler = collections.OrderedDict()  # (track, field or "eq"/"send") -> body: a newer value replaces a queued older one
        self._offen = collections.Counter()    # optimistic key -> posts queued or in flight
        self._logzeit = {}                     # reason -> time of its last log line
        if starte:
            threading.Thread(target=self._senden_lauf, daemon=True).start()
            threading.Thread(target=self._poll_lauf, daemon=True).start()
            threading.Thread(target=self._regel_lauf, daemon=True).start()

    @staticmethod
    def _optimistisch(pfad, body):
        """Key of the optimistic value (self.mute / self.raster) a post stands for, or None."""
        if pfad == "/loopdeck/spur" and "mute" in body:
            return ("mute", body.get("track"))
        if pfad == "/loopdeck/spur":
            for gruppe in ("kill", "send"):
                if isinstance(body.get(gruppe), dict) and len(body[gruppe]) == 1:
                    return ("streifen", body.get("track"), gruppe, next(iter(body[gruppe])))
        if pfad == "/loopdeck/raster":
            return ("raster",)
        return None

    def senden(self, pfad, body):
        """Queue a request that must happen exactly as asked (never merged); it goes ahead of queued control values."""
        with self._cv:
            k = self._optimistisch(pfad, body)
            if k:
                self._offen[k] += 1
            self._eilig.append((pfad, body, k))
            self._cv.notify()

    def haelfte(self, seite):
        return self.sichten[seite].haelfte if self.sichten else seite - 1

    def deck(self, seite):
        """The half of the player side `seite` shows, as {gruppe_id, raster, spuren}; None without a player."""
        if not self.player:
            return None
        ab = self.haelfte(seite) * s8_loopdeck.HALF
        return {"gruppe_id": self.player.get("group_id"), "raster": self.player.get("raster"),
                "spuren": self.player.get("tracks", [])[ab:ab + s8_loopdeck.HALF]}

    def braucht_stand(self):
        return self.launchpad or "loops" in (self.ansicht.get(1), self.ansicht.get(2))

    def aufnehmen(self, place, offen):
        """CAPTURE on place `place`. Its own thread: the first recording opens the live project, which can take seconds."""
        threading.Thread(target=self.aufnahme_druck, args=(place, offen), daemon=True).start()

    def aufnahme_druck(self, place, offen):
        """One press: end the open recording of the place when one is under way, cancel the one of fixed length that CAPTURE ordered
        there, else order 4 bars (`offen`: an open length) of the place, before its fader, into the loop track of its number."""
        quelle = f"container/{place}"
        try:
            auftraege = (self.anfrage("/loopdeck/mitschnitt") or {}).get("auftraege") or []
            under_way = [a for a in auftraege if a.get("quelle") == quelle and a.get("zustand") in ("wartet", "laeuft")]
            laeuft = next((a for a in under_way if a.get("beats") == 0), None)
            own = self.capture_orders.get(place)   # the agent and the page order recordings of the same place: those are not ours
            fixed = next((a for a in under_way if a.get("beats") and a.get("id") == own and a.get("track") == place), None)
            if laeuft:
                pfad, body = "/loopdeck/mitschnitt_ende", {"id": laeuft.get("id")}
            elif fixed:
                pfad, body = "/loopdeck/mitschnitt_ende", {"id": fixed.get("id"), "cancel": True}
            else:
                pfad, body = "/loopdeck/mitschnitt", {"track": place, "quelle": quelle, "beats": 0 if offen else REC_BEATS,
                                                      "abgriff": "vor_fader"}
            answer = self.anfrage(pfad, body, timeout=LADEN_S)
            grund = _grund(answer)
            if pfad == "/loopdeck/mitschnitt" and grund is None and not offen:
                order = (answer.get("auftrag") or {}).get("id")
                if not any(a.get("id") == order for a in auftraege):   # else the server answered with one it already had
                    self.capture_orders[place] = order
        except Exception as e:  # HTTP errors carry the reason in the body
            grund = (_grund(e=e) if hasattr(e, "read") else None) or "no answer"
        self.abgelehnt = None if grund is None else (s8_loopdeck.refusal_text(place, grund), time.monotonic())
        if grund:
            self.log("record place", place, "refused:", grund)

    def regeln(self, seite, track, feld, wert):
        """A fader or knob of side `seite` moved (feld "fader_db", "filter", "eq:<band>" or "send:<key>"): goes out on the next tick, at most
        30 per second per control. The side is only part of the throttle key: each side remembers what it sent."""
        self.drossel.setze((seite, track, feld), wert)

    def vergessen(self, seite, track, feld):
        self.drossel.vergiss((seite, track, feld))

    def tick(self, jetzt=None):
        """Move due control values into the queue. Nothing without a player in the last stand: a fader touch must never create or open
        anything."""
        for (_, track, feld), wert in self.drossel.faellig(time.monotonic() if jetzt is None else jetzt):
            if not self.player:
                continue
            with self._cv:
                if ":" in feld:  # eq:<band> / send:<key>: one queued post per track and group, its keys merge
                    gruppe, key = feld.split(":", 1)
                    body = self._regler.setdefault((track, gruppe), {"track": track, gruppe: {}})
                    body[gruppe][key] = wert
                else:
                    self._regler[(track, feld)] = {"track": track, feld: wert}  # replaces a queued older value
                self._cv.notify()

    def beat_jetzt(self, jetzt=None):
        """Core beat now, extrapolated from the last poll with its bpm; None before the first poll."""
        if not self.takt or self.takt[0] is None:
            return None
        beat, bpm, zeit = self.takt
        return beat + ((time.monotonic() if jetzt is None else jetzt) - zeit) * (bpm or 0) / 60.0

    def _log(self, grund, *a):
        jetzt = time.monotonic()
        if jetzt - self._logzeit.get(grund, -LOG_S) >= LOG_S:
            self._logzeit[grund] = jetzt
            self.log(*a)

    def _melde(self, pfad, body):
        try:
            if pfad == "/loopdeck/laden":  # slow, called once, never retried
                r = self.anfrage(pfad, body, timeout=LADEN_S)
            else:
                r = self.anfrage(pfad, body)
            g = _grund(r)
            if g:  # a refusal; ok:true answers (also with `abgelehnt` lists) are not errors
                self._log(g, "loopdeck", pfad, body, "->", r)
        except Exception as e:  # HTTP errors carry the reason in the body
            text = e.read().decode(errors="replace")[:200] if hasattr(e, "read") else str(e)
            self._log(text[:60], "loopdeck", pfad, body, "failed:", text)

    def _naechste(self):
        """Next queued request (path, body, key) or None: urgent ones first, then the oldest control value."""
        with self._cv:
            if self._eilig:
                return self._eilig.popleft()
            if self._regler:
                return "/loopdeck/spur", self._regler.popitem(last=False)[1], None
        return None

    def _fertig(self, k):
        if k:
            with self._cv:
                self._offen[k] -= 1
                if self._offen[k] <= 0:
                    del self._offen[k]

    def _bearbeite(self, pfad, body, k):
        try:
            self._melde(pfad, body)
        finally:
            self._fertig(k)

    def leeren(self):
        """Work off the queue in this thread (tests, no thread running)."""
        while True:
            n = self._naechste()
            if n is None:
                return
            self._bearbeite(*n)

    def _senden_lauf(self):
        while True:
            with self._cv:
                while not self._eilig and not self._regler:
                    self._cv.wait()
            n = self._naechste()
            if n is None:
                continue
            pfad, body, k = n
            if pfad == "/loopdeck/laden":  # its own thread: the 10 s wait must not hold back pads and faders
                threading.Thread(target=self._bearbeite, args=n, daemon=True).start()
            else:
                self._bearbeite(pfad, body, k)

    def holen(self):
        """One poll: update self.player from GET /loopdeck/stand. False when the request failed (last state is kept). The
        optimistic grid and mute values are kept while their post is still queued or in flight."""
        vorher = set(self._offen)
        try:
            r = self.anfrage("/loopdeck/stand") or {}
        except Exception as e:
            g = _grund(e=e) if hasattr(e, "read") else None
            if g in KEIN_DECK:  # the server says: no project open / no loop deck
                self.player = None
                self._log("stand " + g, "loopdeck stand:", g)
                return False
            self._fehler += 1
            if self._fehler in (1, 20) or self._fehler % 200 == 0:
                self.log("loopdeck stand failed (%d in a row): %s" % (self._fehler, e))
            return False
        self._fehler = 0
        if r.get("ok", True) is False:  # {ok:false, grund}
            self.player = None
            self._log("stand " + str(r.get("grund")), "loopdeck stand refused:", r)
            return False
        self.player = r.get("player") or None
        jetzt = set(self._offen)
        if ("raster",) not in vorher and ("raster",) not in jetzt:
            self.raster = None
        for k in [k for k in self.mute if ("mute", k) not in vorher and ("mute", k) not in jetzt]:
            self.mute.pop(k, None)
        for k in [k for k in self.streifen if not any(("streifen", k[0], g, k[2]) in vorher | jetzt for g in ("kill", "send"))]:
            self.streifen.pop(k, None)
        beat, bpm = r.get("beat"), r.get("bpm")
        self.takt = (float(beat), float(bpm or 0), time.monotonic()) if isinstance(beat, (int, float)) else None
        return True

    def _regel_lauf(self):
        while True:
            self.tick()
            time.sleep(TICK_S)

    def _poll_lauf(self):
        while True:
            if self.braucht_stand():
                self.holen()
            time.sleep(POLL_S)
