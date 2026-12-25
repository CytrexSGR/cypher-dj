# mk2_box.py: groovebox logic of the Maschine MK2 pads (pure: no USB, no HTTP of its own; the netz object does the I/O).
# The 16 pads are tracks 1..16 of the focused groovebox place. Pad numbers are the ones printed on the MK2: pad 1 bottom-left
# (report index 12), pad 13 top-left (report index 0). Spec: docs/superpowers/specs/2026-12-04-mk2-groovebox.md
import json
import math
import queue
import threading
import time

import konsole
import mk2_pads as P
import throw_keys
from mk2_hands import RATES, Hands, thread_starter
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
STUMM = (60, 0, 0)       # a muted track that has notes
WIPE = (90, 0, 0)        # ERASE held: a pad with hits
ROOT = 0.6               # KEYS, CHORDS: the pads on the root of the key, in the track colour
ROLL_REPEAT_S = 0.4      # a held roll is said again this often (the core drops one after 2 s)
PRESSURE_STEP, PRESSURE_GAP = 4, 0.05   # a roll takes a new velocity from this much change, this often at most
# the key (or what the hand did) that a refused route stands for, as the display names it
ROUTE_KEYS = {"aufnahme": "REC", "schritt": "STEP", "zelle": "STEP", "noten": "NOTES", "befehle": "EDIT", "kanal": "MUTE", "stopp": "STOP", "start": "PLAY"}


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


def noten_schritte(projekt, spur_id, slot, toene=None):
    """0-based steps that hold a note (of the pitches `toene`, when given) in cell `slot` (1..16) of the track `spur_id` of the project."""
    for s in (projekt or {}).get("spuren") or []:
        if s.get("id") == spur_id:
            mz = s.get("mzellen") or []
            z = mz[slot - 1] if 1 <= slot <= len(mz) else None
            return {math.floor(n["beat"] * 4 + 1e-6) for n in (z or {}).get("noten") or [] if toene is None or n.get("ton") in toene}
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
                rgb = (255, 0, 0) if sicht.get("wipe") else WEISS
            elif sicht.get("wipe") and schritte:
                rgb = WIPE
            elif n in (sicht.get("stumm") or ()):
                rgb = STUMM if schritte else _skaliert(STUMM, 0.3)
            elif laeuft is not None and laeuft in noten_schritte(sicht.get("projekt"), s.get("spur_id"), lauf["muster"]):
                rgb = farbe
            elif schritte:
                rgb = _skaliert(farbe, NOTEN_GEWAEHLT if gew else NOTEN)
            else:
                rgb = _skaliert(WEISS, BASIS_GEWAEHLT if gew else BASIS)
        out[1 + 3 * i:4 + 3 * i] = bytes(c >> 1 for c in rgb)
    return bytes(out)


def feld_rahmen(sicht):
    """0x80 pad report of a layout other than the track layout, from sicht["felder"]: dark = dead pad, white = held, full colour = a hit of that pitch sits on
    the running step, dimmed colour = the pattern has that pitch, dim white else; KEYS and CHORDS light the roots, 16 LEVELS rises in brightness."""
    eintrag = sicht.get("eintrag") or {}
    spuren = eintrag.get("spuren") or []
    gehalten = sicht.get("gehalten") or ()
    layout = sicht.get("layout")
    out = bytearray(49)
    out[0] = 0x80
    for i, f in enumerate(sicht.get("felder") or []):
        if f is None or f.spur > len(spuren):
            continue
        s = spuren[f.spur - 1]
        lauf = s.get("lauf")
        slot = aktuelles_muster(lauf, sicht.get("slot"))
        zellen = s.get("zellen") or []
        zelle = zellen[slot - 1] if 1 <= slot <= len(zellen) else None
        farbe = _farbe(zelle)
        toene = None if layout == "levels" else set(f.tones)
        schritte = noten_schritte(sicht.get("projekt"), s.get("spur_id"), slot, toene)
        laeuft = None
        if lauf and lauf.get("muster") is not None and 1 <= lauf["muster"] <= len(zellen):
            laeuft = lauf_schritt(lauf, zellen[lauf["muster"] - 1], sicht.get("beat"))
        spielt_jetzt = laeuft is not None and layout != "levels" and laeuft in noten_schritte(sicht.get("projekt"), s.get("spur_id"), lauf["muster"], toene)
        if i in gehalten:
            rgb = (255, 0, 0) if sicht.get("wipe") else WEISS
        elif sicht.get("wipe") and schritte:
            rgb = WIPE
        elif layout == "levels":
            rgb = _skaliert(farbe, 0.08 + 0.92 * f.vel / 127)
        elif spielt_jetzt:
            rgb = farbe
        elif layout in ("keys", "chords"):
            rgb = _skaliert(farbe, ROOT) if f.root else _skaliert(WEISS, BASIS)
        elif schritte:
            rgb = _skaliert(farbe, NOTEN_GEWAEHLT)
        else:
            rgb = _skaliert(WEISS, BASIS)
        out[1 + 3 * i:4 + 3 * i] = bytes(c >> 1 for c in rgb)
    return bytes(out)


def mute_rahmen(sicht):
    """0x80 pad report while MUTE or SOLO is held: the pads are the tracks. Muted = red, playing = the track colour; while something is soloed the soloed
    tracks are yellow."""
    spuren = (sicht.get("eintrag") or {}).get("spuren") or []
    solo = sicht.get("solo") or ()
    out = bytearray(49)
    out[0] = 0x80
    for i in range(16):
        n = PAD_SPUR(i)
        if n > len(spuren):
            continue
        s = spuren[n - 1]
        zellen = s.get("zellen") or []
        slot = aktuelles_muster(s.get("lauf"), sicht.get("slot"))
        farbe = _farbe(zellen[slot - 1] if 1 <= slot <= len(zellen) else None)
        if n in solo:
            rgb = (255, 200, 0)
        elif n in (sicht.get("stumm") or ()):
            rgb = STUMM
        else:
            rgb = _skaliert(farbe, 0.7)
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
    trigs = noten_schritte(sicht.get("projekt"), s.get("spur_id"), slot, sicht.get("step_tones"))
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
        self.shift_down, self.throws = False, throw_keys.ThrowKeys("mk2", log)   # SCENE held throws the machine (mk2.py sends)
        self.letzte_gruppen = None
        self.anschlag = Anschlag()
        self.klingt = {}           # pad -> {platz, spur, tones, roll (spacing or None), vel, sent} with notes on
        self.gedrueckt = set()     # pads that are down (any reason)
        self.nur_wahl = set()      # pads whose hit was a track pick or a MUTE / SOLO / ERASE hit (no sound)
        self.jetzt = None
        self.letzter = None
        self.regler = Drehknoepfe(netz, log, self._sender)   # the eight knobs on the sound of the selected track
        self.hands = Hands(self)   # NOTE REPEAT, MUTE, SOLO, ERASE, REC, SWING, TEMPO
        self.slow = thread_starter # a write that answers late (tempo) goes on a thread of its own
        self.feld = {}             # pad -> what it was when it went down (mk2_pads.Field)
        self.druck = {}            # pad -> pressure now
        self.wahl = {}             # track key -> the pad layout picked with PAD MODE
        self.nur_spuren = set()    # places on which PAD MODE picked the track layout: it stays when another track is selected
        self.oktave = {}           # track key -> octaves of KEYS and CHORDS
        self.seite_scheiben = 0    # page of 16 slices
        self.letzter_ton = {}      # track key -> the pitch played last (16 LEVELS plays it)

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
        """End every note and roll, write what is pending, store open knob grips, then stop the own sender thread (nothing to stop with an injected sender)."""
        self.throws.drop()
        self.throws.work()
        for i in list(self.klingt):
            self._los(i)
        if self.hands.solos:
            self.hands.end_solos(self._sicht().get("stand"), self._now())
        self.hands.close(self._now())
        self.regler.schliessen()
        if self._ende_q is not None:
            self._ende_q(None)
            self._faden.join(1.0)

    def _post(self, pfad, body):
        def tu():
            try:
                self.netz.post(pfad, body)
            except Exception as e:
                self.refused(pfad, e, body)   # never retried
        self._sender(tu)

    def refused(self, pfad, e, body=None):
        """A write that did not go through: logged, and the reason of the server on the display."""
        self.log("MK2: post failed", pfad, body, e)
        try:
            j = json.load(e)   # an HTTPError carries the answer of the page server
            text = j.get("text") or j.get("fehler")
        except Exception:
            text = None
        if text:
            was = pfad.rsplit('/', 1)[-1]
            self.hands.say(f"{ROUTE_KEYS.get(was, was.upper())}: {text}", self._now())

    def _now(self):
        return self.jetzt if self.jetzt is not None else time.monotonic()

    def _sicht(self):
        s = (self.lage.sicht() if self.lage is not None else None) or {}
        self.platz = ort(s.get("stand"), s.get("fokus_spur_id"), self.platz)
        wunsch = getattr(self.lage, "pads_wunsch", None)
        if wunsch is not None:
            wunsch(self.platz)
        return s

    # -- pad layouts ------------------------------------------------------------------------------------------------
    def _antwort(self, s):
        """The /maschine/pads answer of the place the box is on, or {}."""
        p = s.get("pads")
        return p[1] if p and p[0] == self.platz and p[1] else {}

    def _info(self, s, e, n):
        """The layouts of track n: the server's, or (not read yet, another track) the track layout as it always was."""
        spur_id = (e.get("spuren") or [])[n - 1].get("spur_id")
        liste = self._antwort(s).get("spuren") or []
        if n <= len(liste) and liste[n - 1].get("spur_id") == spur_id:
            return liste[n - 1]
        return {"key": spur_id, "spur_id": spur_id, "auto": "tracks", "layouts": ["tracks"], "ton": 36 if e.get("typ") in BASS_TYPEN else 60}

    def _gewaehlt_info(self, s, e):
        n = min(self.gewaehlt, len(e["spuren"]))
        return n, self._info(s, e, n)

    def layout(self, s, e):
        if not (e or {}).get("spuren") or self.platz in self.nur_spuren:
            return "tracks"
        _, info = self._gewaehlt_info(s, e)
        w = self.wahl.get(info["key"])
        return w if w in info["layouts"] else info["auto"]

    def _felder(self, s, e, layout):
        n, info = self._gewaehlt_info(s, e)
        antwort = self._antwort(s)
        return P.fields(layout, n, info, P.key_of(antwort, s.get("harmonie")), octave=self.oktave.get(info["key"], 0), page=self.seite_scheiben,
                        reverse=self.shift, level_tone=self.letzter_ton.get(info["key"]), names=antwort.get("names"))

    def _feld(self, i, s, e):
        """What pad `i` plays now, or None for a dead pad."""
        if not e.get("spuren"):
            return None
        layout = self.layout(s, e)
        if layout != "tracks":
            return self._felder(s, e, layout)[i]
        n = PAD_SPUR(i)
        if n > len(e["spuren"]):
            return None
        return P.Field(n, (self._info(s, e, n)["ton"],), whole=True)

    def _naechstes_layout(self):
        """PAD MODE: the next layout the selected track offers."""
        s = self._sicht()
        e = self._eintrag(s)
        if e is None or not e.get("spuren"):
            return
        _, info = self._gewaehlt_info(s, e)
        jetzt, alle = self.layout(s, e), info["layouts"]
        neu = alle[(alle.index(jetzt) + 1) % len(alle)] if jetzt in alle else alle[0]
        self.nur_spuren.discard(self.platz)
        self.wahl.pop(info["key"], None)
        if neu == "tracks" and neu != info["auto"]:
            self.nur_spuren.add(self.platz)
        elif neu != info["auto"]:
            self.wahl[info["key"]] = neu

    def _eintrag(self, s):
        e = (s.get("stand") or {}).get(str(self.platz)) if self.platz else None
        return e if isinstance(e, dict) else None

    def pad(self, ev):
        i = ev.index
        if ev.kind == "pad_down":
            self.gedrueckt.add(i)
            self._los(i)                                       # a pad whose release was lost ends first
            s = self._sicht()
            e = self._eintrag(s)
            n = PAD_SPUR(i)
            if e is None:
                return
            h = self.hands
            if h.mute or h.solo:                               # the pads are the tracks
                if n <= len(e.get("spuren") or []):
                    (h.toggle_mute if h.mute else h.toggle_solo)(e, self.platz, n, self._now())
                self.nur_wahl.add(i)
                return
            if h.erase:
                self._wische(i, s, e)
                self.nur_wahl.add(i)
                return
            if self.modus == "step" and not self.select:       # a step hit is no track pick: pads beyond the tracks still count (one-track types)
                if e.get("spuren"):                            # an entry without tracks: silent, as it was when the pad was beyond the tracks
                    self._schritt(e, i)
                self.nur_wahl.add(i)
                return
            if self.select:
                if n <= len(e.get("spuren") or []):
                    self.gewaehlt = n
                    self.nur_wahl.add(i)
                return
            f = self._feld(i, s, e)
            if f is None:
                return
            self.feld[i], self.druck[i] = f, ev.value
            if f.vel is not None:          # 16 LEVELS: the pad is the velocity, nothing to wait for
                self._an(i, f.vel)
            else:
                self.anschlag.neu(i, ev.value)
        elif ev.kind == "pad_aftertouch":
            self.druck[i] = ev.value
            v = self.anschlag.probe(i, ev.value)
            if v is not None:
                self._an(i, v)
            else:
                self._druck_folgt(i)
        elif ev.kind == "pad_up":
            self.gedrueckt.discard(i)
            self.hands.wipe_stop(i, self._now())
            if i in self.nur_wahl:
                self.nur_wahl.discard(i)
                return
            v = self.anschlag.aus(i)
            if v is not None:
                self._an(i, v)
            self._los(i)
            self.feld.pop(i, None)
            self.druck.pop(i, None)

    def _sende_an(self, k):
        for ton in k["tones"]:
            if k["roll"] is None:
                self.netz.note(k["platz"], k["spur"], ton, k["vel"])
            else:
                self.netz.note(k["platz"], k["spur"], ton, k["vel"], repeat=k["roll"])

    def _sende_aus(self, k, pad):
        """The offs of the notes of `k`; a pitch another pad still holds goes on sounding."""
        for ton in k["tones"]:
            if any(j != pad and o["platz"] == k["platz"] and o["spur"] == k["spur"] and ton in o["tones"] for j, o in self.klingt.items()):
                continue
            if k["roll"] is None:
                self.netz.note(k["platz"], k["spur"], ton, 0)
            else:
                self.netz.note(k["platz"], k["spur"], ton, 0, repeat=0)

    def _los(self, i):
        k = self.klingt.pop(i, None)
        if k is not None:
            self._sende_aus(k, i)

    def _druck_folgt(self, i):
        """A held roll takes its velocity from the pressure."""
        k, f = self.klingt.get(i), self.feld.get(i)
        if k is None or k["roll"] is None or f is None or f.vel is not None:
            return
        v, jetzt = geschwindigkeit(self.druck.get(i, 0)), self._now()
        if abs(v - k["vel"]) >= PRESSURE_STEP and jetzt - k["sent"] >= PRESSURE_GAP:
            k["vel"], k["sent"] = v, jetzt
            self._sende_an(k)

    def _wiederholung(self, an):
        """NOTE REPEAT down or up: held pads turn into rolls; on release the rolls end (their pads stay silent until lifted)."""
        self.hands.repeat = an
        if not an:
            for i, k in list(self.klingt.items()):
                if k["roll"] is not None:
                    self._los(i)
            return
        noten = [k for k in list(self.klingt.values()) if k["roll"] is None]
        # every held note ends first, also a pitch two pads hold: the roll that takes over only ever ends a roll
        for platz, spur, ton in sorted({(k["platz"], k["spur"], ton) for k in noten for ton in k["tones"]}):
            self.netz.note(platz, spur, ton, 0)
        for k in noten:
            k["roll"], k["sent"] = self.hands.length, self._now()
            self._sende_an(k)

    def _takt(self, k):
        """A rate picked while pads are held: their rolls change at once."""
        self.hands.rate = k
        for r in self.klingt.values():
            if r["roll"] is not None:
                r["roll"], r["sent"] = self.hands.length, self._now()
                self._sende_an(r)

    def _wische(self, i, s, e):
        """ERASE + pad: what the pad stands for is wiped while it is held."""
        spuren = e.get("spuren") or []
        f = self._feld(i, s, e)
        if f is None or f.spur > len(spuren):
            return
        toene = None if f.whole else f.tones
        if self.layout(s, e) == "slices":
            toene = tuple(t for t in f.tones for t in (t % P.SLICE_REVERSED, t % P.SLICE_REVERSED + P.SLICE_REVERSED))
        self.hands.wipe_start(i, self.platz, f.spur, spuren[f.spur - 1].get("spur_id"), toene)

    def _schritt(self, e, i):
        """STEP hit on report index i: toggle that step of the selected track in its current pattern (nothing beyond the cell)."""
        n = min(self.gewaehlt, len(e["spuren"]))
        slot = aktuelles_muster(e["spuren"][n - 1].get("lauf"), self.slot)
        _, zelle = _spur_zelle(e, n, slot)
        schritt = SEITE_SCHRITTE * self.seite + i + 1
        if schritt > zell_schritte(zelle):
            return
        body = {"platz": self.platz, "spur": n, "slot": slot, "schritt": schritt}
        s = self._sicht()
        ton = self._schritt_ton(s, e)
        if ton is None:
            self._post("/maschine/schritt", body)
        else:
            self._schritt_eines_tons(s, e["spuren"][n - 1], zelle, {**body, "ton": ton})

    def _schritt_ton(self, s, e):
        """On a drum graph STEP mode writes one drum, the one hit last (the kick at first); None on every other track."""
        _, info = self._gewaehlt_info(s, e)
        drums = [d["ton"] for d in info.get("drums") or []]
        if not drums:
            return None
        letzter = self.letzter_ton.get(info["key"])
        return letzter if letzter in drums else info["ton"]

    def _schritt_eines_tons(self, s, spur, zelle, body):
        """POST /maschine/schritt with `ton`. A page server without that field answers argument_unbekannt: then the same toggle as a note diff."""
        von, ton = (body["schritt"] - 1) / 4, body["ton"]
        noten = []
        for track in (s.get("projekt") or {}).get("spuren") or []:
            if track.get("id") == spur.get("spur_id"):
                cells = track.get("mzellen") or []
                cell = cells[body["slot"] - 1] if body["slot"] <= len(cells) else None
                noten = (cell or {}).get("noten") or []
        weg = [x["id"] for x in noten if x.get("ton") == ton and von - 1e-6 <= x["beat"] < von + 0.25 - 1e-6]
        neu = {"beat": von, "ton": ton, "vel": 100, "laenge": 0.25}

        def ersatz():
            kopf = {"platz": body["platz"], "spur": body["spur"], "slot": body["slot"]}
            if zelle is None:
                return "/maschine/zelle", {**kopf, "zelle": {"name": f"P{body['slot']}", "farbe": body["slot"] - 1, "art": "midi",
                                                             "laenge_beats": 4, "noten": [neu]}}
            return "/maschine/noten", {**kopf, "label": "Toggle step", **({"weg": weg} if weg else {"dazu": [neu]})}

        def tu():
            try:
                self.netz.post("/maschine/schritt", body)
                return
            except Exception as ex:
                try:
                    grund = json.load(ex).get("fehler")
                except Exception:
                    grund = None
                if grund != "argument_unbekannt":
                    self.refused("/maschine/schritt", ex, body)
                    return
            pfad, ersatz_body = ersatz()
            try:
                self.netz.post(pfad, ersatz_body)
            except Exception as ex:
                self.refused(pfad, ex, ersatz_body)
        self._sender(tu)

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
        s = self._sicht()
        e, f = self._eintrag(s), self.feld.get(i)
        if e is None or f is None or f.spur > len(e.get("spuren") or []):
            return
        k = {"platz": self.platz, "spur": f.spur, "tones": f.tones, "roll": self.hands.length if self.hands.repeat else None,
             "vel": vel, "sent": self._now()}
        self.klingt[i] = k
        if f.vel is None and not f.whole:
            self.letzter_ton[self._info(s, e, f.spur)["key"]] = f.tones[0]
        self._sende_an(k)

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
        if ev.name == "shift":
            self.shift_down = bool(ev.value)   # also in desk mode, where SHIFT itself goes on to the desk
        if ev.name == "scene":  # held: the groove machine in front goes into the echo, with SHIFT the spring
            if not ev.value:
                self.throws.up("scene")
            elif self.platz:
                self.throws.down("scene", "spring" if self.shift_down else "echo", konsole.PLACE_LETTERS[self.platz - 1])
            return True
        if ev.name == "control":
            if ev.value:
                self.desk = not self.desk
                self.shift = False
            return True
        if ev.name == "note_repeat":
            self._wiederholung(bool(ev.value))
            return True
        if ev.name in ("mute", "solo"):
            setattr(self.hands, ev.name, bool(ev.value))
            return True
        if ev.name == "erase":
            self.hands.erase = bool(ev.value)
            if not ev.value:
                for i in list(self.hands.wiping):
                    self.hands.wipe_stop(i, self._now())
            return True
        if ev.name == "rec":
            if ev.value:
                e = self._eintrag(self._sicht())
                self.hands.rec(e, self.platz, self.gewaehlt, self._now())
            return True
        if ev.name in ("swing", "tempo"):
            if ev.value:
                self.hands.wheel = None if self.hands.wheel == ev.name else ev.name
            return True
        if ev.name.startswith("top_") and self.hands.repeat:   # NOTE REPEAT held: the keys above the displays are the rates
            if ev.value:
                self._takt(int(ev.name[-1]) - 1)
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
            if ev.value:
                if self.modus == "pad":
                    self._naechstes_layout()
                self.modus = "pad"
            return True
        if ev.name in ("step_left", "step_right") and self.modus == "step":
            if ev.value:
                d = 1 if ev.name == "step_right" else -1
                self.seite = max(0, min(self._seiten() - 1, self.seite + d))
            return True
        if ev.name in ("step_left", "step_right") and self._blaettern(0):   # KEYS, CHORDS: octave; SLICES: the next 16
            if ev.value:
                self._blaettern(1 if ev.name == "step_right" else -1)
            return True
        return False

    def _blaettern(self, d):
        """Moves the octave or the slice page by `d`; returns (can go down, can go up) before the move, None where the step keys mean nothing."""
        s = self._sicht()
        e = self._eintrag(s)
        if e is None or not e.get("spuren"):
            return None
        layout = self.layout(s, e)
        _, info = self._gewaehlt_info(s, e)
        if layout in ("keys", "chords"):
            o = self.oktave.get(info["key"], 0)
            if d:                                                # d = 0 only asks (the lights ask from the other thread)
                self.oktave[info["key"]] = max(-P.OCTAVES, min(P.OCTAVES, o + d))
            return o > -P.OCTAVES, o < P.OCTAVES
        seiten = min(P.SLICE_PAGES, -(-(info.get("slices") or 0) // 16))
        if layout == "slices" and seiten > 1:
            p = min(self.seite_scheiben, seiten - 1)
            if d:
                self.seite_scheiben = max(0, min(seiten - 1, p + d))
            return p > 0, p < seiten - 1
        return None

    def rad(self, delta):
        """The big wheel: the rate while NOTE REPEAT is held, else swing or tempo while that key is lit. False when it has no target."""
        if self.hands.repeat:
            k = max(0, min(len(RATES) - 1, self.hands.rate + delta))
            if k != self.hands.rate:
                self._takt(k)
            return True
        if self.hands.wheel is None:
            return False
        self.hands.turn(delta, self.shift, self._eintrag(self._sicht()), self.platz, self._now())
        return True

    def knopf_leds(self):
        """Button LEDs the box owns (0..127); `mk2.leds` merges them into the 0x82 report."""
        h = self.hands
        leds = {"control": HELL if self.desk else SCHWACH, "step": HELL if self.modus == "step" else SCHWACH,
                "pad_mode": HELL if self.modus == "pad" else SCHWACH, "select": HELL if self.select else SCHWACH,
                "note_repeat": HELL if h.repeat else SCHWACH, "mute": HELL if h.mute else SCHWACH,
                "solo": HELL if h.solo or h.soloed(self._eintrag(self._sicht()), self.platz) else SCHWACH,
                "swing": HELL if h.wheel == "swing" else SCHWACH, "tempo": HELL if h.wheel == "tempo" else SCHWACH,
                "scene": HELL if self.throws.holds("scene") else SCHWACH if self.platz else 0}
        if h.repeat:        # the rates over the keys above the displays
            leds.update({f"top_{k}": HELL if k - 1 == h.rate else SCHWACH for k in range(1, 9)})
        elif not self.desk:   # the knob pages of the selected track: bright = shown, dim = there, dark = none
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
        else:
            wohin = self._blaettern(0)
            if wohin:
                aus.update({name: SCHWACH for name, da in zip(("step_left", "step_right"), wohin) if da})
        if (e or {}).get("spuren"):
            aus["rec"] = HELL if self.hands.armed(e, self.platz, self._now()) else SCHWACH
            aus["erase"] = HELL if self.hands.erase else SCHWACH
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
        self.hands.tick(jetzt, self._sicht())
        for k in list(self.klingt.values()):   # a copy: the reader thread adds and removes pads
            if k["roll"] is not None and jetzt - k["sent"] >= ROLL_REPEAT_S:   # still held: the core keeps the roll
                k["sent"] = jetzt
                self._sende_an(k)
        self._stelle_regler()
        self.regler.tick(jetzt)

    def _anzeige_sicht(self, s):
        jetzt = self.jetzt if self.jetzt is not None else time.monotonic()
        beat = self.uhr.beat(jetzt) if self.uhr is not None else None
        e, h = self._eintrag(s), self.hands
        spuren = (e or {}).get("spuren") or []
        halten = h.mute or h.solo
        layout = "tracks" if halten or not spuren else self.layout(s, e)
        felder, taste, oktave = None, None, 0
        if layout != "tracks":
            felder = self._felder(s, e, layout)
            _, info = self._gewaehlt_info(s, e)
            oktave = self.oktave.get(info["key"], 0)
            if layout in ("keys", "chords"):
                taste = P.key_of(self._antwort(s), s.get("harmonie"))[2]
        step_tones, step_name = None, None
        if self.modus == "step" and spuren:
            ton = self._schritt_ton(s, e)
            if ton is not None:
                _, info = self._gewaehlt_info(s, e)
                step_tones, step_name = {ton}, next((d["name"] for d in info.get("drums") or [] if d["ton"] == ton), None)
        rad = None
        if h.wheel == "swing":
            rad = f"SWING {round(h.swing(e, self.platz, jetzt))} %"
        elif h.wheel == "tempo":
            bpm = h.tempo(jetzt)
            rad = f"TEMPO {bpm:.1f}" if bpm is not None else "TEMPO --"
        return {"eintrag": e, "projekt": s.get("projekt"), "beat": beat, "gewaehlt": self.gewaehlt,
                "slot": self.slot, "gehalten": self.gedrueckt, "seite": self.seite, "modus": self.modus, "platz": self.platz,
                "knoepfe": self.regler.sicht(), "layout": layout, "felder": felder, "key_text": taste, "octave": oktave,
                "stumm": {n for n in range(1, len(spuren) + 1) if h.muted(e, self.platz, n, jetzt)},
                "solo": h.soloed(e, self.platz), "mute_held": h.mute, "solo_held": h.solo, "wipe": h.erase,
                "rates": [name for _, name in RATES] if h.repeat else None, "rate": h.rate,
                "rec": h.armed(e, self.platz, jetzt), "wheel": rad, "message": h.said(jetzt), "step_tones": step_tones, "step_name": step_name}

    def bild_sicht(self):
        """Snapshot for the displays (`mk2_bild.bilder`), or None in desk mode where the Baukasten desk draws them."""
        return None if self.desk else self._anzeige_sicht(self._sicht())

    def rahmen(self):
        s = self._sicht()
        if self.modus == "step":
            self.seite = min(self.seite, self._seiten() - 1)   # the pattern changed to a shorter cell
        sicht = self._anzeige_sicht(s)
        if sicht["mute_held"] or sicht["solo_held"]:
            f = mute_rahmen(sicht)
        elif self.modus == "step" and not sicht["wipe"]:
            f = step_rahmen(sicht)
        elif sicht["layout"] == "tracks" or self.select:
            f = pad_rahmen(sicht)
        else:
            f = feld_rahmen(sicht)
        if f == self.letzter:
            return None
        self.letzter = f
        return f
