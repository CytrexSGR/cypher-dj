# deck_page.py: deck actions of the desk through the page server, exactly like the DJ page (POST /deck/hotcue, /deck/loop,
# /deck/sprung, /deck/scrub as Andreas' hand). The page server owns hot cues, loop cues and the active loop (files per track
# version), so this is the right owner, not the kern's hand path. Runs in its own thread so the USB and MIDI loops never wait.
import collections
import json
import queue
import threading
import time
import urllib.error
import urllib.request
from page_url import SEITE  # CYPHERDJ_SEITE, else the page of CYPHERDJ_INSTANZ, else the production page

RASTER = 1  # beats: jumps and new cue points land on the beat grid of the track
ROLL_RASTER = 0.25  # a loop roll starts and ends on the quarter beat, as on the page
SCRUB_TAKT = 1 / 60  # s between two scrub targets (the kern's audible drag expects ~60 Hz, POST /deck/scrub)
NUDGE_LOS = 0.15     # s without an encoder step: the nudge grip is released and the deck plays on from the new place
STOCK_S = 5.0        # timeout of GET /bestand, the list of every prepared version
TELL_RETRY_S = 0.5   # s before a position the page server did not take is sent again
TELL_SETTLE_S = 0.02  # s between the page server's answer and what waits for it: the position goes on to the core over the network, a
                     # value over ALSA; the core takes network commands before MIDI in a cycle (core.cpp), this covers the hop


def _anfrage(pfad, body=None, timeout=1.0):
    req = urllib.request.Request(SEITE + pfad, data=None if body is None else json.dumps(body).encode(),
                                 method="GET" if body is None else "POST", headers={"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read() or b"{}")


class Positions:
    """Where controls stand whose row changed (POST /controller/stellung), so the core scales their next move from there. On its own
    thread: a hot cue or a slow stock list never delays them, and what the page server did not take is sent again, per row only the
    newest position. `then` of a row runs on that thread once the page server has answered for it."""

    def __init__(self, log, thread=True):
        self.log = log
        self.pending = {}   # row path -> (7-bit position, then)
        self.down = False   # the last request did not arrive (said once)
        self.changed = threading.Condition()
        if thread:
            threading.Thread(target=self._loop, daemon=True).start()

    def tell(self, rows, then=None):
        with self.changed:
            self.pending.update((path, (v, then)) for path, v in rows)
            self.changed.notify()

    def overtaken(self, path):
        """A value of this row went to the core over MIDI: a position still pending is older than that."""
        with self.changed:
            self.pending.pop(path, None)

    def work(self):
        """Send what is pending, once. False when it has to be tried again."""
        with self.changed:
            batch = dict(self.pending)
        if not batch:
            return True
        try:
            _anfrage("/controller/stellung", {"stellungen": [{"pfad": p, "wert": v / 127.0} for p, (v, _) in batch.items()]})
        except (OSError, ValueError) as e:
            if not (isinstance(e, urllib.error.HTTPError) and e.code < 500):   # not answered: keep and try again
                if not self.down:
                    self.log("fader positions not told, trying again:", e)
                self.down = True
                return False
            self.log("fader positions refused:", e.code, sorted(batch))
        self.down = False
        with self.changed:
            done = [path for path, item in batch.items() if self.pending.get(path) is item]
            for path in done:
                del self.pending[path]
        waiting = [batch[path][1] for path in done if batch[path][1]]
        if waiting:
            time.sleep(TELL_SETTLE_S)
        for then in waiting:
            try:
                then()
            except Exception as e:  # the sender must live on: every later position goes through it
                self.log("after a fader position:", repr(e))
        return True

    def _loop(self):
        while True:
            with self.changed:
                while not self.pending:
                    self.changed.wait()
            if not self.work():
                time.sleep(TELL_RETRY_S)


class DeckSeite:
    def __init__(self, log):
        self.log = log
        self.q = queue.Queue()
        self._vorne = collections.deque()  # items taken out while coalescing that must run next, in order
        self._nudge = {}  # deck -> [beats moved so far, time of the last step] (worker thread only)
        self._scrub_zeit = 0.0
        self.positions = Positions(log)
        threading.Thread(target=self._lauf, daemon=True).start()

    def hotcue(self, deck, nr, loeschen=False, loop_laenge=4):
        """Traktor way: empty pad = cue here (during a running loop: the loop is stored as a loop cue), set pad = jump there,
        delete = SHIFT + pad."""
        self.q.put(("hotcue", deck, nr, (loeschen, loop_laenge)))

    def spulen(self, deck, beats):
        """Move the playhead by `beats` (browse encoder in the deck view); quick detents are summed into one jump."""
        self.q.put(("sprung", deck, beats, None))

    def to_start(self, deck):
        """SHIFT + CUE: to the first downbeat of the loaded track; a running loop ends first."""
        self.q.put(("to_start", deck, None, None))

    def crossfader_side(self, strip, side):
        """A front switch moved: the crossfader side of a channel (0 A, 1 through, 2 B)."""
        self.q.put(("xfader_side", strip, side, None))

    def loop_groesse(self, deck, laenge):
        """New loop size from the encoder: a running loop takes it and keeps its start; no loop: nothing to send."""
        self.q.put(("groesse", deck, laenge, None))

    def scrub(self, deck, phase, beats):
        """Audible drag (touch strip): phase 1 grips, 2 moves the grip to `beats` from where it started, 0 releases.
        A playing deck keeps running under the grip, so a small move is a nudge; a stopped deck is scrubbed."""
        self.q.put(("scrub", deck, phase, beats))

    def nudge(self, deck, beats):
        """Screen encoder: move a deck by `beats` as one drag; released by itself after NUDGE_LOS without a step."""
        self.q.put(("nudge", deck, beats, None))

    def roll(self, deck, laenge):
        """Loop roll of `laenge` beats from the playhead; 0 ends it."""
        self.q.put(("roll", deck, laenge, None))

    def flux(self, deck, done=None):
        """Slip of the deck on or off, from what the page server says it is now; `done()` after the switch."""
        self.q.put(("flux", deck, done, None))

    def tempo(self, bpm, done):
        """TEMPO knob: the master tempo (POST /tempo); quick detents end in one request. `done(reason)` when the page refuses."""
        self.q.put(("tempo", None, bpm, done))

    def stellung(self, rows, then=None):
        """[(row path, 7-bit position)]: tell the core where controls stand whose row changed, so their next move scales from there
        and no value jumps. `then` runs once the core has been told."""
        self.positions.tell(rows, then)

    def overtaken(self, path):
        """A value of the row `path` went to the core over MIDI."""
        self.positions.overtaken(path)

    def loop(self, deck, laenge=4):
        """Loop on (laenge beats) or off when one runs."""
        self.q.put(("loop", deck, laenge, None))

    @staticmethod
    def _loop_laeuft(deck):
        return any(x.get("deck") == deck and x.get("loop") for x in _anfrage("/lage").get("decks", []))

    def _naechstes(self, block):
        if self._vorne:
            return self._vorne.popleft()
        return self.q.get(timeout=0.05) if block else self.q.get_nowait()

    def _sammle(self, passt, wert, verbinde):
        """Coalesce the items that queued up meanwhile and match `passt`; the first other item runs next."""
        while True:
            try:
                n = self._naechstes(False)
            except queue.Empty:
                return wert
            if passt(n):
                wert = verbinde(wert, n)
            else:
                self._vorne.appendleft(n)
                return wert

    def _scrub(self, deck, phase, beats):
        if phase == 2:  # at most ~60 targets per second; only the latest one counts
            warte = self._scrub_zeit + SCRUB_TAKT - time.monotonic()
            if warte > 0:
                time.sleep(warte)
            beats = self._sammle(lambda n: n[0] == "scrub" and n[1] == deck and n[2] == 2, beats, lambda w, n: n[3])
            self._scrub_zeit = time.monotonic()
        return _anfrage("/deck/scrub", {"deck": deck, "phase": phase, "delta": round(beats, 5)})

    def _nudge_los(self, alle=False):
        jetzt = time.monotonic()
        for deck, (summe, zuletzt) in list(self._nudge.items()):
            if alle or jetzt - zuletzt >= NUDGE_LOS:
                del self._nudge[deck]
                self._melde("nudge", deck, summe, lambda: _anfrage("/deck/scrub", {"deck": deck, "phase": 0, "delta": round(summe, 5)}))

    def _to_start(self, deck):
        """The first downbeat of the loaded version, from the stock list; nothing without a track or without its entry."""
        loaded = next((x for x in _anfrage("/lage").get("decks", []) if x.get("deck") == deck), {})
        if not loaded.get("material_id"):
            return None
        entries = [e for e in _anfrage("/bestand", timeout=STOCK_S) if e.get("material_id") == loaded["material_id"]]
        entry = next((e for e in entries if e.get("basis_bpm") == loaded.get("basis_bpm")), entries[0] if entries else None)
        if entry is None:
            return None
        if loaded.get("loop"):  # the core would drag a running loop along
            _anfrage("/deck/loop", {"deck": deck, "laenge": 0, "raster": RASTER})
        return _anfrage("/deck/sprung", {"deck": deck, "ziel": entry.get("erste_eins_quell_beat") or 0, "raster": RASTER})

    def _melde(self, art, deck, a, tu):
        try:
            r = tu()
            if r is not None and (not r.get("ok", True) or r.get("fehler")):
                self.log("deck action", art, deck, a, "->", r)
        except Exception as e:  # HTTP errors carry the reason in the body
            text = e.read().decode(errors="replace")[:200] if hasattr(e, "read") else str(e)
            self.log("deck action", art, deck, a, "failed:", text)

    def _lauf(self):
        while True:
            try:
                art, deck, a, b = self._naechstes(True)
            except queue.Empty:
                self._nudge_los()
                continue
            self._melde(art, deck, a, lambda: self._aktion(art, deck, a, b))
            self._nudge_los()

    def _aktion(self, art, deck, a, b):
        if art == "scrub":
            return self._scrub(deck, a, b)
        if art == "nudge":
            a = self._sammle(lambda n: n[0] == "nudge" and n[1] == deck, a, lambda w, n: w + n[2])
            if deck not in self._nudge:
                self._nudge[deck] = [0.0, 0.0]
                _anfrage("/deck/scrub", {"deck": deck, "phase": 1, "delta": 0})
            g = self._nudge[deck]
            g[0] += a
            g[1] = time.monotonic()
            return self._scrub(deck, 2, g[0])
        if art == "hotcue":
            loeschen, laenge = b
            if loeschen:
                return _anfrage("/deck/hotcue", {"deck": deck, "nr": a, "aktion": "loeschen", "raster": RASTER})
            if str(a) in (_anfrage(f"/deck/hotcues?deck={deck}") or {}):
                return _anfrage("/deck/hotcue", {"deck": deck, "nr": a, "raster": RASTER, "aktion": "spielen"})
            if self._loop_laeuft(deck):  # Traktor: an empty cue button during a loop saves that loop
                return _anfrage("/deck/hotcue", {"deck": deck, "nr": a, "raster": RASTER, "aktion": "setzen",
                                                 "aus_loop": True, "laenge": laenge})
            return _anfrage("/deck/hotcue", {"deck": deck, "nr": a, "raster": RASTER, "aktion": "setzen", "art": "shot"})
        if art == "xfader_side":  # `deck` is the strip of the channel
            return _anfrage("/regler", {"pfad": f"{deck}/xseite", "nach": a, "ab": "jetzt"})
        if art == "roll":
            return _anfrage("/deck/roll", {"deck": deck, "laenge": a, "raster": ROLL_RASTER})
        if art == "flux":
            r = _anfrage("/deck/slip", {"deck": deck, "an": not _anfrage(f"/deck/slip?deck={deck}").get("an")})
            if a:
                a()
            return r
        if art == "to_start":
            return self._to_start(deck)
        if art == "tempo":
            a = self._sammle(lambda n: n[0] == "tempo", a, lambda w, n: n[2])
            try:
                return _anfrage("/tempo", {"bpm": a})
            except urllib.error.HTTPError as error:
                b(json.loads(error.read() or b"{}").get("fehler") or "refused")
                return None
        if art == "sprung":  # sum detents that queued up meanwhile for the same deck
            a = self._sammle(lambda n: n[0] == "sprung" and n[1] == deck, a, lambda w, n: w + n[2])
            if not a:
                return None
            return _anfrage("/deck/sprung", {"deck": deck, "delta": a, "raster": 0})
        if art == "groesse":
            if not self._loop_laeuft(deck):
                return None
            return _anfrage("/deck/loop", {"deck": deck, "laenge": a, "raster": RASTER, "behalte_start": True})
        return _anfrage("/deck/loop", {"deck": deck, "laenge": 0 if self._loop_laeuft(deck) else a, "raster": RASTER})
