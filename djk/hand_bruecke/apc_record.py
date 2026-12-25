# apc_record.py: the record arm keys of the APC20 (note 48, channel n) as the REC key of place n in the DJ console view: record place n into track n of
# the loop player, before the fader, with the open length: the first press starts on the next bar, the second one ends it on the next bar line
# (at most 16 bars). In PRODUCTION the keys arm project tracks as before (apc_production.py), which pult_bridge.py keeps away from here.
# Routes, the ones the page uses: POST /loopdeck/mitschnitt, POST /loopdeck/mitschnitt_ende, GET /loopdeck/mitschnitt (channel_export.ts). The lamp of
# the key is off, or blinks while an order of the place waits or runs. The protocol (APC40 rev 1) knows only on and off for this lamp, so the bridge
# blinks it itself. A refusal (full track, another project open) leaves the lamp off and writes one log line.
# The protocol says record arm is a toggle button in generic mode (note-on on one press, note-off on the next); like the arm in PRODUCTION only a
# note-on is a press. Not measured on the unit.
import queue
import threading
import time

import konsole
from apc_session import KOPF, _anfrage

ARM = 48
SPALTEN = len(konsole.PLACE_STRIPS)   # one column per place
BEATS = 0                             # the open length: press to start, press to end
BLINK_HZ = 2.0
POLL_S = 0.25
OFFEN = ("wartet", "laeuft")


def deck_rows(data, bridge):
    """The columns of the deck players in the DJ console view: clip rows 3 / 4 = hot cue 1 / 2, row 5 = loop, through the page server
    (`bridge.deck`, deck_page.py), not through the core's mapping. True when the message is one of these keys (their release is swallowed too)."""
    if len(data) != 3 or data[0] & 0xF0 not in (0x80, 0x90) or (data[0] & 0x0F) >= konsole.PLAYERS or data[1] not in (55, 56, 57):
        return False
    if data[0] & 0xF0 == 0x90 and data[2]:
        d = (data[0] & 0x0F) + 1
        bridge.deck.loop(d) if data[1] == 57 else bridge.deck.hotcue(d, data[1] - 54)
    return True


class ApcRecord:
    """`led(bytes)` sends to the APC20; `holen(path, body, headers)` calls the page server."""

    def __init__(self, log, led, holen=_anfrage):
        self.log, self.led, self.holen = log, led, holen
        self.auftraege = []      # the open orders of the last read
        self.gezeigt = {}        # channel -> velocity sent
        self.q = queue.Queue()
        self.fort = False        # the last read failed (logged once)

    def starte(self, stop, an=lambda: True):
        """`an()` says whether the keys are ours (not in PRODUCTION)."""
        threading.Thread(target=self._abfrage, args=(stop, an), daemon=True).start()
        threading.Thread(target=self._arbeit, daemon=True).start()

    def vom_apc(self, data):
        """True for a message of a record arm key (taken), else False. Only a note-on with a velocity records."""
        if len(data) != 3 or data[0] & 0xF0 not in (0x80, 0x90) or (data[0] & 0x0F) >= SPALTEN or data[1] != ARM:
            return False
        if data[0] & 0xF0 == 0x90 and data[2]:
            self.q.put((data[0] & 0x0F) + 1)
        return True

    def hole(self):
        try:
            r = self.holen("/loopdeck/mitschnitt")
            self.auftraege = [a for a in r.get("auftraege") or [] if a.get("zustand") in OFFEN]
            self.fort = False
        except (OSError, ValueError, AttributeError) as e:
            if not self.fort:
                self.fort = True
                self.log("APC20 record: page server call failed: /loopdeck/mitschnitt", e)

    def zeige(self, jetzt, an=True):
        if not an:
            self.gezeigt = {}   # PRODUCTION owns the lamps; afterwards they are sent again
            return
        hell = int(jetzt * BLINK_HZ * 2) % 2 == 0
        offen = {a.get("quelle") for a in list(self.auftraege)}
        for c in range(SPALTEN):
            v = 127 if hell and f"container/{c + 1}" in offen else 0
            if self.gezeigt.get(c) != v:
                self.led(bytes([0x90 | c, ARM, v]))
                self.gezeigt[c] = v

    def _druecke(self, n):
        self.hole()
        quelle = f"container/{n}"
        offen = next((a for a in self.auftraege if a.get("quelle") == quelle and a.get("beats") == 0), None)
        if offen:
            pfad, body = "/loopdeck/mitschnitt_ende", {"id": offen.get("id")}
        else:
            pfad, body = "/loopdeck/mitschnitt", {"track": n, "quelle": quelle, "beats": BEATS, "abgriff": "vor_fader"}
        try:
            r = self.holen(pfad, body, KOPF)
            if isinstance(r, dict) and r.get("ok") is False:
                self.log("APC20 record: place", n, "refused:", r.get("grund"), r.get("text", ""))
        except (OSError, ValueError) as e:
            self.log("APC20 record: page server call failed:", pfad, e)
        self.gezeigt.pop(n - 1, None)   # the key may have toggled its own lamp: set it again
        if not self.fort:
            self.hole()

    def _arbeite_einen(self, block=False):
        self._druecke(self.q.get(block=block))

    def _arbeit(self):
        while True:
            try:
                self._arbeite_einen(block=True)
            except Exception as e:   # a malformed answer must not end the thread
                self.log("APC20 record:", repr(e))

    def _abfrage(self, stop, an):
        naechste = 0.0
        while not stop.is_set():
            jetzt = time.monotonic()
            if jetzt >= naechste:
                naechste = jetzt + POLL_S
                self.hole()
            self.zeige(jetzt, an())
            stop.wait(0.05)
