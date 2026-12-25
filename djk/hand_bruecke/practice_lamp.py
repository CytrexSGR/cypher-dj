# practice_lamp.py: the lamp of the practice key on the APC20 (channel 1, note 86, the bottom scene key). The page server says what it shows
# (GET /practice, field lamp): yellow while the one comes, green or red after a try. The key itself needs nothing here: the core reports it as the
# learn target modul/practice/key. While another view owns the scene keys the lamp is left alone and sent again afterwards.
import threading
import time

from apc_session import _anfrage

NOTE = 86
FARBEN = {"green": 1, "red": 3, "yellow": 5}
POLL_S = 0.1        # while practice runs: the colour comes with the try
IDLE_S = 1.0        # nobody practises: one look a second is enough


def ours(apc, pages, session):
    """Is the bottom scene key ours? Not while PRODUCTION drives the keys, a DESK or MACHINE page is chosen or SESSION shows its scenes."""
    return not apc.an() and not (pages and pages.aktiv()) and not session.haelt_zurueck(bytes([0x90, NOTE, 0]))


class PracticeLamp:
    """`led(bytes)` sends to the APC20; `holen(path)` calls the page server."""

    def __init__(self, led, holen=_anfrage):
        self.led, self.holen = led, holen
        self.lamp = "off"
        self.active = False      # practice is running
        self.gezeigt = 0         # velocity on the device as far as we know

    def starte(self, stop, an=lambda: True):
        """`an()` says whether the key is ours right now."""
        threading.Thread(target=self._lauf, args=(stop, an), daemon=True).start()

    def hole(self):
        try:
            view = self.holen("/practice")
            self.lamp, self.active = view.get("lamp", "off"), bool(view.get("active"))
        except (OSError, ValueError, AttributeError):
            self.lamp, self.active = "off", False    # no log line: apc_record already says when the page server is away

    def zeige(self, an=True):
        if not an:
            self.gezeigt = 0     # the other view owns the lamp; ours is sent again afterwards
            return
        v = FARBEN.get(self.lamp, 0)
        if v != self.gezeigt:
            self.led(bytes([0x90, NOTE, v]))
            self.gezeigt = v

    def _lauf(self, stop, an):
        while not stop.is_set():
            self.hole()
            self.zeige(an())
            stop.wait(POLL_S if self.active else IDLE_S)
