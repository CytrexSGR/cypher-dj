# mk2_box.py: groovebox logic of the Maschine MK2 pads (pure: no USB, no HTTP of its own; the netz object does the I/O).
# The 16 pads are tracks 1..16 of the focused groovebox place. Pad numbers are the ones printed on the MK2: pad 1 bottom-left
# (report index 12), pad 13 top-left (report index 0). Spec: docs/superpowers/specs/2026-12-04-mk2-groovebox.md
import math
import queue
import threading
import time

import konsole
from mk2_knoepfe import Drehknoepfe
from s8_loopdeck import PALETTE   # the 16 cell colours; Zelle.farbe is an index 0..15

HOHE_PAD = 3331          # measured maximum pressure
SCHWELLE = 200           # pad threshold of the driver
DUNKEL = (0, 0, 0)
ORANGE = (255, 120, 0)
WEISS = (255, 255, 255)
BASIS = 0.10             # dim white of a track without notes
BASIS_GEWAEHLT = 0.25    # the selected track has a brighter base
NOTEN = 0.35             # track colour when the pattern has notes
NOTEN_GEWAEHLT = 0.55


def PAD_SPUR(i):
    """Report index i (0..3 top row ... 12..15 bottom row) -> track 1..16 (pad 1 is bottom-left)."""
    return (3 - i // 4) * 4 + i % 4 + 1


def ort(stand, fokus_spur_id, alt):
    """Machine place (A..H as 1..8) the bridge plays on: the one listing the focus track, else `alt` if it still holds a machine, else the lowest."""
    stand = stand or {}

    def eintrag(n):
        e = stand.get(str(n))
        return e if isinstance(e, dict) else None

    if fokus_spur_id is not None:
        for n in range(1, konsole.MACHINE_PLACES + 1):
            e = eintrag(n)
            if e and any(s.get("spur_id") == fokus_spur_id for s in e.get("spuren") or []):
                return n
    if alt is not None and eintrag(alt):
        return alt
    for n in range(1, konsole.MACHINE_PLACES + 1):
        if eintrag(n):
            return n
    return None


def geschwindigkeit(peak):
    return max(1, min(127, round(1 + 126 * math.sqrt(max(0, peak - SCHWELLE) / (HOHE_PAD - SCHWELLE)))))


class Anschlag:
    """Collects the first pressure samples of a pad hit; the velocity is the peak once a sample falls or 4 samples are in."""

    def __init__(self, proben=4):
        self.proben = proben
        self.stand = {}   # pid -> [samples, peak, last, decided]

    def neu(self, pid, p):
        self.stand[pid] = [1, p, p, False]

    def probe(self, pid, p):
        s = self.stand.get(pid)
        if s is None or s[3]:
            return None
        s[0] += 1
        fiel = p < s[2]
        s[1], s[2] = max(s[1], p), p
        if fiel or s[0] >= self.proben:
            s[3] = True
            return geschwindigkeit(s[1])
        return None

    def aus(self, pid):
        """Forget the pad; the velocity of the peak so far when the hit was not yet decided, else None."""
        s = self.stand.pop(pid, None)
        return geschwindigkeit(s[1]) if s is not None and not s[3] else None


def aktuelles_muster(lauf, gewaehlt):
    lauf = lauf or {}
    for v in ((lauf.get("wartend") or {}).get("muster"), lauf.get("muster"), gewaehlt):
        if v is not None:
            return v
    return 1


def lauf_schritt(lauf, zelle, beat):
    """The 0-based step a playing cell is at, or None (port of public/maschine/model.js laufSchritt, swing ignored)."""
    if not lauf or lauf.get("muster") is None or not zelle or beat is None or not math.isfinite(beat):
        return None
    if beat < lauf["ab_beat"]:
        return None
    P = zelle["laenge_beats"] / (zelle.get("tempo_faktor") or 1)
    L = zelle["laenge_beats"] * 4
    if not P > 0:
        return None
    return math.floor((((beat - lauf["ab_beat"]) % P + P) % P) / P * L)


def noten_schritte(projekt, spur_id, slot):
    """0-based steps that hold a note in cell `slot` (1..16) of the track `spur_id` of the project."""
    for s in (projekt or {}).get("spuren") or []:
        if s.get("id") == spur_id:
            mz = s.get("mzellen") or []
            z = mz[slot - 1] if 1 <= slot <= len(mz) else None
            return {math.floor(n["beat"] * 4 + 1e-6) for n in (z or {}).get("noten") or []}
    return set()


def _farbe(zelle):
    """RGB of a cell: `farbe` is the palette index 0..15 of the page (ZellenSicht.farbe); anything else falls back to ORANGE."""
    f = (zelle or {}).get("farbe")
    if isinstance(f, int) and not isinstance(f, bool) and 0 <= f < len(PALETTE):
        return PALETTE[f]
    return ORANGE


def _skaliert(rgb, f):
    return tuple(int(c * f) for c in rgb)


def pad_rahmen(sicht):
    """49-byte 0x80 pad report from a snapshot: {eintrag, projekt, beat, gewaehlt, slot, gehalten}. 7-bit values."""
    eintrag = sicht.get("eintrag") or {}
    spuren = eintrag.get("spuren") or []
    gehalten = sicht.get("gehalten") or ()
    out = bytearray(49)
    out[0] = 0x80
    for i in range(16):
        n = PAD_SPUR(i)
        if n > len(spuren):
            rgb = DUNKEL
        else:
            s = spuren[n - 1]
            gew = sicht.get("gewaehlt") == n
            lauf = s.get("lauf")
            slot = aktuelles_muster(lauf, sicht.get("slot"))
            zellen = s.get("zellen") or []
            zelle = zellen[slot - 1] if 1 <= slot <= len(zellen) else None
            schritte = noten_schritte(sicht.get("projekt"), s.get("spur_id"), slot)
            farbe = _farbe(zelle)
            laeuft = None
            if lauf and lauf.get("muster") is not None:
                lz = zellen[lauf["muster"] - 1] if 1 <= lauf["muster"] <= len(zellen) else None
                laeuft = lauf_schritt(lauf, lz, sicht.get("beat"))
            if i in gehalten:
                rgb = WEISS
            elif laeuft is not None and laeuft in noten_schritte(sicht.get("projekt"), s.get("spur_id"), lauf["muster"]):
                rgb = farbe
            elif schritte:
                rgb = _skaliert(farbe, NOTEN_GEWAEHLT if gew else NOTEN)
            else:
                rgb = _skaliert(WEISS, BASIS_GEWAEHLT if gew else BASIS)
        out[1 + 3 * i:4 + 3 * i] = bytes(c >> 1 for c in rgb)
    return bytes(out)


SEITE_SCHRITTE = 16      # steps on one STEP page (the 16 pads)
SEITEN_MAX = 8           # pages 0..7 (a cell has at most 128 steps)


BASS_TYPEN = ("rb338", "lowline", "rawline")   # default pad pitch 36 (bass range); other types play 60


def _spur_zelle(e, n, slot):
    """(track entry, cell or None) of track n at pattern `slot` in the place entry `e`."""
    s = e["spuren"][n - 1]
    zellen = s.get("zellen") or []
    return s, (zellen[slot - 1] if 1 <= slot <= len(zellen) else None)


def zell_schritte(zelle):
    """Steps of a cell; an empty slot counts as the new cell the route writes (4 beats)."""
    return int(round(((zelle or {}).get("laenge_beats") or 4) * 4))


def step_rahmen(sicht):
    """49-byte 0x80 pad report of STEP mode: {eintrag, projekt, beat, gewaehlt, slot, seite}. Pad = report index i = step 16 * page + i + 1:
    dark beyond the cell length, dim white = no trig, track colour = trig, white = the running step."""
    eintrag = sicht.get("eintrag") or {}
    spuren = eintrag.get("spuren") or []
    out = bytearray(49)
    out[0] = 0x80
    if not spuren:
        return bytes(out)
    n = min(sicht.get("gewaehlt") or 1, len(spuren))
    s = spuren[n - 1]
    slot = aktuelles_muster(s.get("lauf"), sicht.get("slot"))
    _, zelle = _spur_zelle(eintrag, n, slot)
    laenge = zell_schritte(zelle)
    trigs = noten_schritte(sicht.get("projekt"), s.get("spur_id"), slot)
    farbe = _farbe(zelle)
    lauf = s.get("lauf")
    laeuft = None
    if lauf and lauf.get("muster") == slot:
        laeuft = lauf_schritt(lauf, zelle, sicht.get("beat"))
    for i in range(16):
        schritt = SEITE_SCHRITTE * (sicht.get("seite") or 0) + i
        if schritt >= laenge:
            rgb = DUNKEL
        elif schritt == laeuft:
            rgb = WEISS
        elif schritt in trigs:
            rgb = farbe
        else:
            rgb = _skaliert(WEISS, BASIS)
        out[1 + 3 * i:4 + 3 * i] = bytes(c >> 1 for c in rgb)
    return bytes(out)


GRUPPE_DUNKEL, GRUPPE_GEFUELLT, GRUPPE_GEWAEHLT, GRUPPE_SPIELT = 0.0, 0.12, 0.5, 1.0   # group LED brightness


def slots_gefuellt(e):
    """Slots (1..16) that hold a cell on any track of the place entry."""
    return {k + 1 for s in (e or {}).get("spuren") or [] for k, z in enumerate(s.get("zellen") or []) if z}


def spielt(e):
    """Pattern (1..16) the place plays now, or None. The place-level run state names it, else the first playing track."""
    m = ((e or {}).get("lauf") or {}).get("muster")
    if m is not None:
        return m
    for s in (e or {}).get("spuren") or []:
        if (s.get("lauf") or {}).get("muster") is not None:
            return s["lauf"]["muster"]
    return None


def stopp_wartet(e):
    """True when a stop is already queued for the place (a waiting launch without a pattern)."""
    w = ((e or {}).get("lauf") or {}).get("wartend")
    return bool(w) and w.get("muster") is None


def gruppen_rahmen(e, gewaehlt, versatz=0):
    """57-byte 0x81 group report: group k = slot versatz + k + 1 (versatz 8 while SHIFT is held). Dark = empty on every track, dim = filled,
    bright = selected, full = playing. The transport bytes 49..56 are filled by `Box.rahmen_gruppen`."""
    out = bytearray(57)
    out[0] = 0x81
    gefuellt, laeuft = slots_gefuellt(e), spielt(e)
    for k in range(8):
        slot = versatz + k + 1
        zelle = next((s["zellen"][slot - 1] for s in (e or {}).get("spuren") or []
                      if len(s.get("zellen") or []) >= slot and s["zellen"][slot - 1]), None)
        if slot == laeuft:
            f = GRUPPE_SPIELT
        elif slot == gewaehlt:
            f = GRUPPE_GEWAEHLT
        elif slot in gefuellt:
            f = GRUPPE_GEFUELLT
        else:
            f = GRUPPE_DUNKEL
        c = bytes(int(x * f) >> 1 for x in _farbe(zelle))
        out[1 + 6 * k:4 + 6 * k] = c
        out[4 + 6 * k:7 + 6 * k] = c
    return bytes(out)


# Bytes 49..56 of the 0x81 report, measured on the unit with a camera (2026-12-23): one brightness each, in the order of the button report.
TRANSPORT = {"restart": 49, "step_left": 50, "step_right": 51, "grid": 52, "play": 53, "rec": 54, "erase": 55, "shift": 56}
HELL, SCHWACH = 127, 16   # full: runs or is on; dim: a press does something; dark: nothing


class Box:
    """PAD and STEP mode of the groovebox. `netz` has note(platz, spur, ton, vel) and post(pfad, body); the snapshot comes from
    `lage.sicht()` and the clock from `uhr.beat(jetzt)` (default: netz.lage and netz.uhr). `sender(f)` runs f on the sender thread
    (default: one own thread; a test passes `lambda f: f()`)."""

    def __init__(self, netz, log, lage=None, uhr=None, sender=None):
        self.netz, self.log = netz, log
        self.modus = "pad"         # "pad" | "step"
        self.seite = 0             # STEP page 0..7
        self._ende_q = None
        self._sender = sender if sender is not None else self._faden_sender()
        self.lage = lage if lage is not None else getattr(netz, "lage", None)
        self.uhr = uhr if uhr is not None else getattr(netz, "uhr", None)
        self.platz = None
        self.gewaehlt = 1          # selected track (what STEP mode edits)
        self.slot = None           # selected pattern slot (slice 3)
        self.select = False        # SELECT held
        self.shift = False         # SHIFT held: the groups pick slots 9..16
        self.desk = False          # True = desk mode: groups and encoders belong to the Baukasten desk (CONTROL toggles)
        self.letzte_gruppen = None
        self.anschlag = Anschlag()
        self.klingt = {}           # pad -> (platz, spur, ton) with a note on sent
        self.gedrueckt = set()     # pads that are down (any reason)
        self.nur_wahl = set()      # pads whose hit was a track pick (no sound)
        self.jetzt = None
        self.letzter = None
        self.regler = Drehknoepfe(netz, log, self._sender)   # the eight knobs on the sound of the selected track

    def _faden_sender(self):
        q = queue.Queue()

        def lauf():
            while True:
                f = q.get()
                if f is None:
                    return
                f()

        self._faden = threading.Thread(target=lauf, daemon=True)
        self._faden.start()
        self._ende_q = q.put
        return q.put

    def schliessen(self):
        """Store open knob grips, then stop the own sender thread (nothing to stop with an injected sender)."""
        self.regler.schliessen()
        if self._ende_q is not None:
            self._ende_q(None)
            self._faden.join(1.0)

    def _post(self, pfad, body):
        def tu():
            try:
                self.netz.post(pfad, body)
            except Exception as e:
                self.log("MK2: post failed", pfad, body, e)   # never retried
        self._sender(tu)

    def _sicht(self):
        s = (self.lage.sicht() if self.lage is not None else None) or {}
        self.platz = ort(s.get("stand"), s.get("fokus_spur_id"), self.platz)
        return s

    def _eintrag(self, s):
        e = (s.get("stand") or {}).get(str(self.platz)) if self.platz else None
        return e if isinstance(e, dict) else None

    def pad(self, ev):
        i = ev.index
        if ev.kind == "pad_down":
            self.gedrueckt.add(i)
            s = self._sicht()
            e = self._eintrag(s)
            n = PAD_SPUR(i)
            if e is None:
                return
            if self.modus == "step" and not self.select:       # a step hit is no track pick: pads beyond the tracks still count (one-track types)
                if e.get("spuren"):                            # an entry without tracks: silent, as it was when the pad was beyond the tracks
                    self._schritt(e, i)
                self.nur_wahl.add(i)
                return
            if n > len(e.get("spuren") or []):
                return
            if self.select:
                self.gewaehlt = n
                self.nur_wahl.add(i)
                return
            self.anschlag.neu(i, ev.value)
        elif ev.kind == "pad_aftertouch":
            v = self.anschlag.probe(i, ev.value)
            if v is not None:
                self._an(i, v)
        elif ev.kind == "pad_up":
            self.gedrueckt.discard(i)
            if i in self.nur_wahl:
                self.nur_wahl.discard(i)
                return
            v = self.anschlag.aus(i)
            if v is not None:
                self._an(i, v)
            k = self.klingt.pop(i, None)
            if k is not None:
                self.netz.note(k[0], k[1], k[2], 0)

    def _schritt(self, e, i):
        """STEP hit on report index i: toggle that step of the selected track in its current pattern (nothing beyond the cell)."""
        n = min(self.gewaehlt, len(e["spuren"]))
        slot = aktuelles_muster(e["spuren"][n - 1].get("lauf"), self.slot)
        _, zelle = _spur_zelle(e, n, slot)
        schritt = SEITE_SCHRITTE * self.seite + i + 1
        if schritt > zell_schritte(zelle):
            return
        self._post("/maschine/schritt", {"platz": self.platz, "spur": n, "slot": slot, "schritt": schritt})

    def _seiten(self):
        """Pages of the selected track's current cell (1 for a 4-beat cell)."""
        e = self._eintrag(self._sicht())
        if e is None or not e.get("spuren"):
            return 1
        n = min(self.gewaehlt, len(e["spuren"]))
        slot = aktuelles_muster(e["spuren"][n - 1].get("lauf"), self.slot)
        _, zelle = _spur_zelle(e, n, slot)
        return max(1, min(SEITEN_MAX, -(-zell_schritte(zelle) // SEITE_SCHRITTE)))

    def _an(self, i, vel):
        e = self._eintrag(self._sicht())
        if e is None:
            return
        n = PAD_SPUR(i)
        if n > len(e.get("spuren") or []):
            return
        ton = 36 if e.get("typ") in BASS_TYPEN else 60
        self.klingt[i] = (self.platz, n, ton)
        self.netz.note(self.platz, n, ton, vel)

    def _start_slot(self, e):
        """Slot PLAY and RESTART launch: the selected one, else the first filled slot of any track, else 1."""
        if self.slot is not None:
            return self.slot
        return min(slots_gefuellt(e), default=1)

    def _transport(self, name):
        e = self._eintrag(self._sicht())
        if e is None:
            return
        if name == "play" and spielt(e) is not None and not stopp_wartet(e):
            self._post("/maschine/stopp", {"platz": self.platz})
        else:
            self._post("/maschine/start", {"platz": self.platz, "muster": self._start_slot(e)})

    def _gruppe(self, name):
        slot = "abcdefgh".index(name[-1]) + (8 if self.shift else 0) + 1
        self.slot = slot
        e = self._eintrag(self._sicht())
        if e is not None and spielt(e) is not None:
            self._post("/maschine/start", {"platz": self.platz, "muster": slot})

    def taste(self, ev):
        if ev.name == "control":
            if ev.value:
                self.desk = not self.desk
                self.shift = False
            return True
        if not self.desk:
            if ev.name == "shift":
                self.shift = bool(ev.value)
                return True
            if ev.name.startswith("top_"):
                if ev.value:
                    self._stelle_regler()   # the pages of the track selected now, not of the last round
                    self.regler.waehle_seite(int(ev.name[-1]) - 1)
                return True
            if ev.name in ("play", "restart"):
                if ev.value:
                    self._transport(ev.name)
                return True
            if ev.name.startswith("group_"):
                if ev.value:
                    self._gruppe(ev.name)
                return True
        if ev.name == "select":
            self.select = bool(ev.value)
            return True
        if ev.name == "step":
            if ev.value:
                self.modus = "pad" if self.modus == "step" else "step"
                self.seite = 0
            return True
        if ev.name == "pad_mode":
            self.modus = "pad"
            return True
        if ev.name in ("step_left", "step_right") and self.modus == "step":
            if ev.value:
                d = 1 if ev.name == "step_right" else -1
                self.seite = max(0, min(self._seiten() - 1, self.seite + d))
            return True
        return False

    def knopf_leds(self):
        """Button LEDs the box owns (0..127); `mk2.leds` merges them into the 0x82 report."""
        leds = {"control": HELL if self.desk else SCHWACH, "step": HELL if self.modus == "step" else SCHWACH,
                "pad_mode": HELL if self.modus == "pad" else SCHWACH, "select": HELL if self.select else SCHWACH}
        if not self.desk:   # the knob pages of the selected track: bright = shown, dim = there, dark = none
            seiten, gezeigt = self.regler.seiten(), self.regler.gezeigt()
            leds.update({f"top_{k}": (HELL if k - 1 == gezeigt else SCHWACH) if k <= seiten else 0 for k in range(1, 9)})
        return leds

    def transport_leds(self, e):
        """{button: brightness} of the transport block for the place entry `e` (dark buttons are left out)."""
        aus = {"shift": HELL if self.shift else SCHWACH}
        if slots_gefuellt(e):
            aus["restart"] = SCHWACH
            aus["play"] = HELL if spielt(e) is not None else SCHWACH
        if self.modus == "step":
            if self.seite > 0:
                aus["step_left"] = SCHWACH
            if self.seite < self._seiten() - 1:
                aus["step_right"] = SCHWACH
        return aus

    def rahmen_gruppen(self, erzwingen=False):
        """57-byte 0x81 group frame of the groove mode, None when unchanged (or `erzwingen`: always) and in desk mode."""
        if self.desk:
            self.letzte_gruppen = None
            return None
        e = self._eintrag(self._sicht())
        f = bytearray(gruppen_rahmen(e, self.slot or 1, 8 if self.shift else 0))
        for name, wert in self.transport_leds(e).items():
            f[TRANSPORT[name]] = wert
        f = bytes(f)
        if f == self.letzte_gruppen and not erzwingen:
            return None
        self.letzte_gruppen = f
        return f

    def _knopf_ziel(self, s):
        """(platz, track, pattern) the knobs are on: the selected track and the pattern that sounds on it, also while another one waits (a turn goes to what
        is heard). Silent track: the pattern STEP mode shows. None without one."""
        e = self._eintrag(s)
        if e is None or not e.get("spuren"):
            return None
        n = min(self.gewaehlt, len(e["spuren"]))
        lauf = e["spuren"][n - 1].get("lauf")
        spielt_hier = (lauf or {}).get("muster")
        return self.platz, n, spielt_hier if spielt_hier is not None else aktuelles_muster(lauf, self.slot)

    def _stelle_regler(self, s=None):
        s = s if s is not None else self._sicht()
        self.regler.stelle(self._knopf_ziel(s), s.get("knoepfe"))

    def dreh(self, index, delta):
        """Knob `index` (0..7) turned by `delta` detents. False in desk mode, where the Baukasten desk owns the knobs."""
        if self.desk:
            return False
        self._stelle_regler()
        self.regler.drehen(index, delta, self.shift, self.jetzt if self.jetzt is not None else time.monotonic())
        return True

    def tick(self, jetzt):
        self.jetzt = jetzt
        self._stelle_regler()
        self.regler.tick(jetzt)

    def _anzeige_sicht(self, s):
        jetzt = self.jetzt if self.jetzt is not None else time.monotonic()
        beat = self.uhr.beat(jetzt) if self.uhr is not None else None
        return {"eintrag": self._eintrag(s), "projekt": s.get("projekt"), "beat": beat, "gewaehlt": self.gewaehlt,
                "slot": self.slot, "gehalten": self.gedrueckt, "seite": self.seite, "modus": self.modus, "platz": self.platz,
                "knoepfe": self.regler.sicht()}

    def bild_sicht(self):
        """Snapshot for the displays (`mk2_bild.bilder`), or None in desk mode where the Baukasten desk draws them."""
        return None if self.desk else self._anzeige_sicht(self._sicht())

    def rahmen(self):
        s = self._sicht()
        if self.modus == "step":
            self.seite = min(self.seite, self._seiten() - 1)   # the pattern changed to a shorter cell
        sicht = self._anzeige_sicht(s)
        f = step_rahmen(sicht) if self.modus == "step" else pad_rahmen(sicht)
        if f == self.letzter:
            return None
        self.letzter = f
        return f
