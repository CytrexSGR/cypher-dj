# shared.py: what the two controller bridges of the hand (launchkey.py, launchpad.py) share inside the one cypherdj-pult process: the machine place in front,
# the pattern slot that is being edited and the step that is selected on the Launchpad (a key on the Launchkey then sets the note of that step).
# The page keeps its own edit pattern in the browser, so the hand has no way to ask it; the bridges agree on one here. Thread safe (each bridge runs in its own thread).
import threading


class Geteilt:
    def __init__(self):
        self._l = threading.Lock()
        self._platz = None
        self._nr = None
        self._slot = None
        self._schritt = None
        self._wirksam = None   # the slot the last `slot()` answered, to notice an implicit change (the playing pattern moved)

    def vorn(self, platz, nr=None):
        """The machine place and unit in front (None: none). Another place or unit forgets the chosen slot and step (a unit has its own cells)."""
        with self._l:
            if (platz, nr) != (self._platz, self._nr):
                self._platz, self._nr, self._slot, self._schritt, self._wirksam = platz, nr, None, None, None   # idempotent by (place, unit): the second bridge finds the key unchanged and clears nothing

    def waehle_slot(self, slot):
        with self._l:
            if slot != self._slot:
                self._slot, self._schritt = slot, None   # a step belongs to its pattern
            self._wirksam = slot

    def verwirf_schritt(self, schritt):
        """A write on `schritt` was refused: it stays selected only if it was not that step any more (a newer press wins)."""
        with self._l:
            if self._schritt == schritt:
                self._schritt = None

    def waehle_schritt(self, schritt):
        """Select a step (1-based); None clears the selection."""
        with self._l:
            self._schritt = schritt

    def slot(self, v):
        """The slot being edited: the chosen one, else the playing pattern, else the first filled slot, else 1. `v` is GET /maschine/vorn."""
        with self._l:
            if self._slot is not None:
                eff = self._slot
            else:
                eff = self._ableiten(v)
            if self._wirksam is not None and eff != self._wirksam:
                self._schritt = None   # the slot being edited changed implicitly: a step belongs to its pattern
            self._wirksam = eff
            return eff

    @staticmethod
    def _ableiten(v):
        if v:
            if isinstance(v.get("muster"), int) and v["muster"] > 0:
                return v["muster"]
            for i, b in enumerate(v.get("belegt") or []):
                if b:
                    return i + 1
        return 1

    def schritt(self):
        with self._l:
            return self._schritt

    def ziel(self, v):
        """(platz, slot, schritt, spur) of the selected step of the unit in front (`spur` = its unit number), or None when no step is selected."""
        if not v:
            return None
        slot = self.slot(v)   # first: an implicit slot change clears the step
        s = self.schritt()
        return None if s is None else (v["platz"], slot, s, v.get("nr") or 1)


GETEILT = Geteilt()
