# s8_takeover.py: soft takeover for the S8 mixer (gain, eq, filter, fader of A to D, crossfader). The position of a control is not the
# value the studio holds: after a start of the bridge, a restart of the core or a move by Cypher the two differ. A control therefore sends
# only after its position has reached or crossed the held value, then it follows. Found 2026-12-22: a restart of the bridge sent every
# position at once and put +13, +18 and +21 dB of gain on three channels.
# The core scales a move from the position it last heard of, so holding back is not enough: at the pickup the core is first told the
# position of the held value (POST /controller/stellung) and only after that does it get values. Without it the pickup itself jumped
# (measured 2026-12-22 on the core's hand path: GAIN 6.7 dB, EQ 4.5 dB, filter 14 %, fader 3 dB). An answer that comes too late
# voids the pickup: nothing is sent that the hand is not doing right now.
import math
import threading
import time

import s8_map as K

RUHE_S = 0.5     # a control counts as at rest after this time without a move
ALT_S = 3.0      # a studio state older than this says nothing: the control then sends as it is moved
FANG = 1         # steps around the held value that count as reached
QUICK_S = 0.05   # the page server usually answers within this: what the hand moved meanwhile is its own quick move and is sent
NEAR = 2         # after a slower answer only a hand still this close to the told step is followed, else the value would jump there
LATE_S = 0.5     # after this a pickup is void: the control is held again
SEND = "send"    # darf(): send this position
HELD, TELLING, FOLLOWING = range(3)   # waits to meet the value / the core is being told where that is / sends what the hand does

def _fader_db(v):
    """A channel fader on the core's own curve (pult.json fader_db, controls.cpp aus_x). Not the loop player's volume law
    (s8_loopdeck.fader_db), which is twice as steep: with that one the fader picked up at the wrong place."""
    return -200.0 if v <= 0 else 20.0 * math.log10(v / 127.0)


_KANAL = {K.MIX["a"]: "deck/1", K.MIX["b"]: "deck/2", K.MIX["c"]: "pad/1", K.MIX["d"]: "pad/2"}
# cc -> (row, value the core holds while the row was never moved, law of the 7-bit value as in pult.json)
_REIHE = {
    1: ("trim", 0.0, lambda v: -24.0 + 48.0 * v / 127.0),
    2: ("eq/hoch", 0.0, lambda v: -26.0 + 32.0 * v / 127.0),
    3: ("eq/mitte", 0.0, lambda v: -26.0 + 32.0 * v / 127.0),
    4: ("eq/tief", 0.0, lambda v: -26.0 + 32.0 * v / 127.0),
    5: ("filter", 0.0, lambda v: -1.0 + 2.0 * v / 127.0),
    7: ("fader", -200.0, _fader_db),
}
_XFADER = ("xfader", 0.0, lambda v: -1.0 + 2.0 * v / 127.0)


def reihe(kanal, cc):
    """(path, default, law) of a control with soft takeover, else None."""
    if kanal in _KANAL and cc in _REIHE:
        zeile, vorgabe, gesetz = _REIHE[cc]
        return f"{_KANAL[kanal]}/{zeile}", vorgabe, gesetz
    if (kanal, cc) == (K.GLOBAL, 8):
        return _XFADER
    return None


def schritt_von(gesetz, wert):
    """The 7-bit value whose law comes closest to the value the studio holds."""
    return min(range(128), key=lambda v: abs(gesetz(v) - wert))


def _held_step(reihe_, regler):
    pfad, vorgabe, gesetz = reihe_
    wert = regler.get(pfad)
    return schritt_von(gesetz, vorgabe if wert is None else wert)


def studio_rows(stand, jetzt):
    """The control rows as the studio holds them at `jetzt`: the last /lage, with every row an event of the core reported since
    /lage was asked for (/lage is read only every 250 ms). None when the page server has not answered for a while."""
    lage, zeit = stand.get("lage"), stand.get("zeit")
    if not lage or zeit is None or jetzt - zeit > ALT_S:
        return None
    regler = lage.get("regler") or {}
    studio = stand.get("studio")
    newer = studio.rows_since(stand.get("lage_ab", zeit)) if studio else None
    return {**regler, **newer} if newer else regler


class _Control:
    def __init__(self, v7, zeit):
        self.v7, self.zeit, self.stand = v7, zeit, HELD
        self.sent = []         # [(time, step)] the positions the core got that the studio has not been seen to reach yet
        self.seen = None       # the step of the value the studio showed at the last report
        self.ticket, self.since, self.told = 0, 0.0, 0   # of the pickup whose position is on its way to the core

    def note(self, jetzt, v7):
        self.sent.append((jetzt, v7))
        while len(self.sent) > 1 and self.sent[1][0] <= jetzt - ALT_S:   # the last one before the window stays: a resting hand
            del self.sent[0]

    def moved_by_studio(self, ziel, vorher, ruhe):
        """The studio moved the value: the hand was off the control and stands elsewhere, or the reading changed to a step that
        is not on the way still ahead of it. The value passes the positions in the order they were sent, so one it has already
        passed does not come back by the hand's doing."""
        if ruhe >= RUHE_S and abs(ziel - vorher) > FANG:
            return True
        if self.seen is not None and ziel != self.seen:
            for i, (_, step) in enumerate(self.sent):
                if abs(step - ziel) <= FANG:
                    del self.sent[:i]
                    break
            else:
                return True
        self.seen = ziel
        return False


class Uebernahme:
    """State per control: the last 7-bit position, where its pickup stands, and when it last moved. Positions arrive on the
    thread that reads the S8, gefolgt() on the thread that tells the core: bewegt() sends under `lock` for both."""

    def __init__(self):
        self.z = {}   # name -> _Control
        self.lock = threading.RLock()
        self._tickets = 0

    def neu(self):
        """The device came (back): every position is unknown again."""
        with self.lock:
            self.z.clear()

    def halt(self, name):
        """The value of control `name` was moved by somebody else: it is held until the hand meets it."""
        with self.lock:
            c = self.z.get(name)
            if c is not None:
                c.stand, c.seen, c.sent = HELD, None, []

    def bewegt(self, name, reihe_, v7, read, send, tell):
        """One new position of a control: `read()` gives the rows the studio holds now (None while unknown), `send(v7)` puts a
        position out over MIDI, `tell([(row, step)], then=...)` tells the core a position. At the pickup the core is told first
        and the value follows once it has it (gefolgt): the other way round the core scales from an old position and jumps."""
        with self.lock:
            was = self.darf(name, reihe_, v7, read(), time.monotonic())
            if was == SEND:
                send(v7)
            elif was is not None:
                step, ticket = was

                def folgen():
                    with self.lock:
                        v = self.gefolgt(name, ticket, reihe_, read(), time.monotonic())
                        if v is not None:
                            send(v)

                tell([(reihe_[0], step)], then=folgen)

    def darf(self, name, reihe_, v7, regler, jetzt):
        """One new position of a control. None: nothing goes out. SEND: the position goes out. (step, ticket): the hand met the
        value the studio holds; tell the core the position `step` and call gefolgt() once it has it. `regler` are the rows the
        studio holds, None while they are unknown."""
        c = self.z.get(name)
        if c is None:   # first report: only learn where the control stands
            self.z[name] = _Control(v7, jetzt - RUHE_S)
            return None
        vorher, ruhe = c.v7, jetzt - c.zeit
        c.v7, c.zeit = v7, jetzt
        if regler is None:
            c.stand, c.seen, c.sent = FOLLOWING, None, [(jetzt, v7)]
            return SEND
        ziel = _held_step(reihe_, regler)
        if c.stand == TELLING and (jetzt - c.since > LATE_S or abs(ziel - c.told) > FANG):
            c.stand = HELD
        elif c.stand == FOLLOWING and c.moved_by_studio(ziel, vorher, ruhe):
            c.stand = HELD
        if c.stand == TELLING:
            return None
        if c.stand == FOLLOWING:
            c.note(jetzt, v7)
            return SEND
        if not min(vorher, v7) - FANG <= ziel <= max(vorher, v7) + FANG:
            return None
        self._tickets += 1
        c.stand, c.ticket, c.since, c.told, c.seen = TELLING, self._tickets, jetzt, ziel, ziel
        c.sent = [(jetzt, ziel)]
        return ziel, c.ticket

    def gefolgt(self, name, ticket, reihe_, regler, jetzt):
        """The core has the position of this pickup: the 7-bit position the hand stands at now, to be sent, also when the hand
        has stopped. None when the pickup no longer holds (replug, the value was moved meanwhile, the answer came too late for
        where the hand is now): the control is then held and picks up anew."""
        c = self.z.get(name)
        if c is None or c.stand != TELLING or c.ticket != ticket:
            return None
        c.stand = HELD
        age = jetzt - c.since
        if regler is None or age > LATE_S or abs(_held_step(reihe_, regler) - c.told) > FANG:
            return None
        if age > QUICK_S and abs(c.v7 - c.told) > NEAR:
            return None
        c.stand = FOLLOWING
        c.note(jetzt, c.v7)
        return c.v7
