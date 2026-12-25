# launchpad_machine.py: the Launchpad Mini MK3 as the pattern builder of a RAWLINE or a LOWLINE (the machine grid of launchpad.py).
#
# Layout (programmer mode, rows counted from the TOP, 0..7):
#   rows 0-1  the 16 steps (cells 1..8 on the upper row, 9..16 on the lower); a press selects the step and toggles note / rest; the playing step is white
#   rows 2-3  accent per step      rows 4-5  slide per step      rows 6-7  octave per step (a press cycles normal, up, down; colour per state)
#   right column  pattern slots 1..8 (the page key flips to 9..16); a press chooses the slot being edited (it does not launch)
#   top row   CC 91 PLAY, 92 STOP, 93 FILL (held), 94 LATCH, 95 COPY (arm, then press the target slot), 96 page of the slots (follows the slot being edited),
#             97 STEP KEYS (the studio switch: lit while a Launchkey key sets the note of the selected step; default off), 98 STEP PAGE: the grid shows 16 steps,
#             a cell can have up to 128; a press shows the next 16 (wraps over the pages the cell has), the colour is the page
# PLAY, STOP and COPY act on the unit in front (`spur`), never on the whole machine, like the keys of its housing. A refused step write flashes its pad red.
# Every groove machine is served (RAWLINE, LOWLINE, TAKT-16, RB-338, free box); the unit in front (`nr`) is the one whose steps show. What a unit's step has comes from
# the server (`arten` of GET /maschine/schritte_lesen): the rows of a lane the unit does not have stay dark and a press there does nothing (TAKT: steps and accent
# only; the slide and octave rows are dark). A unit without a step model (`modell` null) shows no steps; the slots and the top row still work.
# The layout is the same for the bass machines: the LOWLINE step has the same four things (note or rest, accent, slide, octave); its other lanes (pitch envelope, mod
# step, fine tune, gate, chance) stay with the full view and keep what the cell has.
# It calls the same routes as the full view: /maschine/start, /maschine/stopp, /maschine/fill, /maschine/muster, plus the two step routes of the hand
# (GET /maschine/schritte_lesen, POST /maschine/schritt_aendern). The state lives in the page server; this module keeps only what a press needs
# (page of the slots, copy armed, latch) and what the last read said. The selected step and the slot being edited are shared with the Launchkey (shared.py).
from shared import GETEILT

RECHTS = list(range(89, 18, -10))   # right column CCs, top to bottom
PLAY, STOPP, FILL, LATCH, KOPIE, SEITE, SCHRITT_TASTEN, SCHRITT_SEITE = 91, 92, 93, 94, 95, 96, 97, 98
TOP = (PLAY, STOPP, FILL, LATCH, KOPIE, SEITE, SCHRITT_TASTEN, SCHRITT_SEITE)
TYPEN = ("rawline", "lowline", "takt16", "rb338", "frei")   # every groove machine
SCHRITTE = 16   # the steps one page of the grid shows
BLITZ_S = 0.4   # a refused press flashes its pad this long
ROT = (127, 0, 0)
SEITEN_FARBEN = [(0, 110, 110), (127, 110, 0), (110, 0, 127), (0, 127, 20), (127, 50, 0), (0, 60, 127), (127, 0, 60), (110, 110, 110)]   # colour of CC 98 per step page (128 steps = 8 pages)
ROW0 = {"an": 0, "acc": 2, "slide": 4, "okt": 6}   # first grid row of each lane
ART = {2: "acc", 4: "slide", 6: "okt"}   # first row of each two-row block

DUNKEL = (0, 0, 0)
WEISS = (127, 127, 127)
AUS_SCHRITT = (10, 10, 10)
AN_SCHRITT = (0, 110, 40)
GEW_AUS = (0, 30, 70)
GEW_AN = (0, 110, 127)
ACC = (127, 0, 0)
ACC_SCHWACH = (22, 0, 0)
SLIDE = (127, 90, 0)
SLIDE_SCHWACH = (24, 16, 0)
OKT = {-1: (0, 50, 127), 0: (0, 70, 20), 1: (127, 40, 0)}
FOLGE_LEER = (6, 0, 0)
FOLGE_BELEGT = (0, 30, 127)
FOLGE_SPIELT = (0, 127, 0)
FOLGE_WARTET = (127, 100, 0)
TASTEN = {PLAY: (0, 127, 0), STOPP: (127, 0, 0), FILL: (127, 60, 0), LATCH: (127, 110, 0), KOPIE: (127, 0, 90), SEITE: (0, 110, 110), SCHRITT_TASTEN: (90, 0, 127)}


def skaliert(farbe, f):
    return tuple(int(c * f) for c in farbe)


def pad_index(reihe, spalte):
    """The LED / note index of the pad at row `reihe` from the top (0..7) and column `spalte` (0..7)."""
    return 10 * (8 - reihe) + spalte + 1


def ereignis(daten):
    """What a message is: ('schritt'|'acc'|'slide'|'okt', n 1..16), ('folge', 0..7), ('taste', cc, gedrueckt) or None."""
    if len(daten) != 3:
        return None
    art, nr, wert = daten[0] & 0xF0, daten[1], daten[2]
    if art == 0x90 and wert and 11 <= nr <= 88 and 1 <= nr % 10 <= 8:
        reihe, spalte = 8 - nr // 10, nr % 10 - 1
        if reihe < 2:
            return ("schritt", reihe * 8 + spalte + 1)
        return (ART[reihe - reihe % 2], (reihe % 2) * 8 + spalte + 1)
    if art == 0xB0:
        if nr in RECHTS and wert:
            return ("folge", RECHTS.index(nr))
        if nr in TOP:
            return ("taste", nr, wert > 0)
    return None


class MaschinenRaster:
    """The machine grid. Feed it GET /maschine/vorn (`setze_vorn`) and GET /maschine/schritte_lesen (`setze_schritte`); a press (`druck`) returns the POSTs to send."""

    def __init__(self):
        self.v = None
        self.s = None          # the last read of the steps: {slot, schritte, lauf, ...}
        self.seite = 0         # 0: slots 1..8, 1: slots 9..16
        self.kopieren = False
        self.halt = False      # LATCH: follows the server's `fill` (set at once by a press, corrected by the next read)
        self.fill_gehalten = False
        self.blatt = 0         # the page of 16 steps shown (0-based)
        self.rot = {}          # {LED index: flash until} of refused presses
        self._slot_gesehen = None

    # -- state in ------------------------------------------------------------------------------------------------------------------------
    def setze_vorn(self, v):
        """Returns [(path, body)] to post: a FILL held on the machine or unit that leaves the front ends on its place."""
        alt = (self.v.get("platz"), self.v.get("nr")) if self.v else None
        self.v = v if v and v.get("typ") in TYPEN else None
        posts = []
        if ((self.v.get("platz"), self.v.get("nr")) if self.v else None) != alt:
            if self.fill_gehalten:   # the release of the key will not find it any more
                posts.append(("/maschine/fill", {"platz": alt[0], "an": 0}))
            # the other machine or unit: nothing of the one before is armed, held or shown any more
            self.s, self.kopieren, self.fill_gehalten, self.blatt, self.halt, self.rot = None, False, False, 0, False, {}
            self._slot_gesehen = None
        GETEILT.vorn(self.v["platz"] if self.v else None, self.v.get("nr") if self.v else None)
        if self.v is None:
            self.s, self.kopieren = None, False
            return posts
        self.halt = bool(self.v.get("fill")) and not self.fill_gehalten
        self._folge_slot()
        return posts

    def setze_schritte(self, s):
        self.s = s
        self._klemme_blatt()

    def einheit(self):
        return self.v.get("nr") or 1

    def _folge_slot(self):
        """The page of the slots follows the slot being edited (also when it was chosen on the Launchkey or moved with the playing pattern)."""
        slot = self.slot()
        if slot != self._slot_gesehen:
            self._slot_gesehen = slot
            self.seite = (slot - 1) // 8 if slot <= 16 else 0

    def _laenge(self):
        if self.s and self.s.get("slot") == self.slot():
            return self.s.get("laenge") or SCHRITTE
        return SCHRITTE

    def seiten(self):
        """How many pages of 16 steps the cell being edited has."""
        return max(1, -(-self._laenge() // SCHRITTE))

    def _klemme_blatt(self):
        if self.aktiv():
            self.blatt = min(self.blatt, self.seiten() - 1)
        else:
            self.blatt = 0

    def abgelehnt(self, pfad, koerper, jetzt):
        """The page refused a write (`pfad`, `koerper` as posted): the step is not kept selected and its pad flashes red briefly."""
        if pfad != "/maschine/schritt_aendern" or not self.aktiv():
            return
        n = koerper.get("schritt")
        if not isinstance(n, int):
            return
        GETEILT.verwirf_schritt(n)
        if (n - 1) // SCHRITTE != self.blatt or koerper.get("art") not in ROW0:
            return
        i = (n - 1) % SCHRITTE
        self.rot[pad_index(ROW0[koerper["art"]] + i // 8, i % 8)] = jetzt + BLITZ_S

    def aktiv(self):
        return self.v is not None

    def slot(self):
        return GETEILT.slot(self.v)

    def spielt(self):
        return self.aktiv() and isinstance(self.v.get("muster"), int) and self.v["muster"] > 0

    def lese_pfad(self):
        if not self.v.get("modell"):
            return None
        return f"/maschine/schritte_lesen?platz={self.v['platz']}&slot={self.slot()}&spur={self.v.get('nr') or 1}"

    def arten(self):
        """The lanes the unit in front has (an, acc, slide, okt, ton) from the last read of its steps of this slot; none before the read."""
        if not self.s or self.s.get("slot") != self.slot():
            return ()
        return tuple(self.s.get("arten") or ())

    def schritte(self):
        """The 16 steps of the slot being edited from the last read ([] when the read is not of that slot)."""
        if not self.s or self.s.get("slot") != self.slot():
            return []
        return self.s.get("schritte") or []

    # -- presses -------------------------------------------------------------------------------------------------------------------------
    def druck(self, daten):
        """Handle one message. Returns (posts, neu_lesen): the [(path, body)] to POST and whether the steps must be read again."""
        e = ereignis(daten)
        if e is None or not self.aktiv():
            return [], False
        platz, spur = self.v["platz"], self.einheit()
        self._folge_slot()
        self._klemme_blatt()
        if e[0] in ("schritt", "acc", "slide", "okt"):
            n = e[1] + self.blatt * SCHRITTE
            art = "an" if e[0] == "schritt" else e[0]
            if art not in self.arten() or n > (self.s.get("laenge") or SCHRITTE):   # a lane the unit lacks or a step beyond its cell: dark, no press
                return [], False
            if e[0] == "schritt":
                GETEILT.waehle_schritt(n)
            return [("/maschine/schritt_aendern", {"platz": platz, "slot": self.slot(), "schritt": n, "art": art, "spur": spur})], True
        if e[0] == "folge":
            slot = self.seite * 8 + e[1] + 1
            if self.kopieren:
                self.kopieren = False
                von = self.slot()
                if slot == von:
                    return [], False
                return [("/maschine/muster", {"platz": platz, "aktion": "kopieren", "muster": von, "nach": slot, "spur": spur, "nach_spur": spur})], True
            GETEILT.waehle_slot(slot)
            return [], True
        _, cc, an = e
        if cc == SCHRITT_TASTEN:
            return ([("/maschine/schritt_tasten", {"an": not self.v.get("schritt_tasten")})] if an else []), False
        if cc == SEITE:
            if an:
                self.seite = 1 - self.seite
            return [], False
        if cc == SCHRITT_SEITE:
            if an:
                self.blatt = (self.blatt + 1) % self.seiten()
            return [], False
        if cc == PLAY and an:
            slot, belegt = self.slot(), self.v.get("belegt") or []
            if not (slot <= len(belegt) and belegt[slot - 1]):
                return [], False   # an empty slot: the housing disables its start key there
            return [("/maschine/start", {"platz": platz, "muster": slot, "spur": spur})], False
        if cc == STOPP and an:
            return [("/maschine/stopp", {"platz": platz, "spur": spur})], False
        if cc == KOPIE and an:
            self.kopieren = not self.kopieren
            return [], False
        if cc == LATCH and an:
            self.halt = not self.halt
            self.fill_gehalten = False
            return [("/maschine/fill", {"platz": platz, "an": 1 if self.halt else 0})], False
        if cc == FILL:
            if an and not self.halt:
                self.fill_gehalten = True
                return [("/maschine/fill", {"platz": platz, "an": 1})], False
            if not an and self.fill_gehalten:
                self.fill_gehalten = False
                if not self.halt:
                    return [("/maschine/fill", {"platz": platz, "an": 0})], False
        return [], False

    # -- LEDs ----------------------------------------------------------------------------------------------------------------------------
    def leds(self, jetzt=None):
        """{index: (r, g, b)} for every control of the grid (dark where nothing is shown); `jetzt` (a clock) lets refused presses flash."""
        aus = {}
        for r in range(8):
            for c in range(8):
                aus[pad_index(r, c)] = DUNKEL
        for cc in TOP:
            aus[cc] = DUNKEL
        for cc in RECHTS:
            aus[cc] = DUNKEL
        if not self.aktiv():
            return aus
        self._folge_slot()
        self._klemme_blatt()
        v, st = self.v, self.schritte()
        sel = GETEILT.schritt()
        lauf = self.s.get("lauf") if st and self.s else None
        arten, laenge = self.arten(), (self.s.get("laenge") if st and self.s else None) or SCHRITTE
        ab = self.blatt * SCHRITTE   # the first step of the page shown
        for k in range(max(0, min(SCHRITTE, laenge - ab)) if v.get("modell") else 0):
            n = ab + k
            s = st[n] if n < len(st) else {"an": False, "okt": 0, "acc": 0, "slide": 0}
            r0, c = k // 8, k % 8
            an = bool(s["an"])
            if n == lauf:
                farbe = WEISS
            elif n + 1 == sel:
                farbe = GEW_AN if an else GEW_AUS
            else:
                farbe = AN_SCHRITT if an else AUS_SCHRITT
            aus[pad_index(r0, c)] = farbe
            if an and "acc" in arten:
                aus[pad_index(2 + r0, c)] = ACC if s["acc"] else ACC_SCHWACH
            if an and "slide" in arten:
                aus[pad_index(4 + r0, c)] = SLIDE if s["slide"] else SLIDE_SCHWACH
            if an and "okt" in arten:
                aus[pad_index(6 + r0, c)] = OKT[max(-1, min(1, int(s["okt"])))]
        belegt, spielt, wartet = v.get("belegt") or [], v.get("muster"), v.get("wartend")
        slot = self.slot()
        for i, cc in enumerate(RECHTS):
            nr = self.seite * 8 + i + 1
            if nr == slot:
                farbe = WEISS
            elif nr == spielt:
                farbe = FOLGE_SPIELT
            elif wartet == nr:
                farbe = FOLGE_WARTET
            elif nr - 1 < len(belegt) and belegt[nr - 1]:
                farbe = FOLGE_BELEGT
            else:
                farbe = FOLGE_LEER
            aus[cc] = farbe
        hell = {PLAY: self.spielt(), STOPP: self.spielt(), FILL: bool(v.get("fill")) or self.fill_gehalten, LATCH: self.halt,
                KOPIE: self.kopieren, SEITE: self.seite == 1, SCHRITT_TASTEN: bool(v.get("schritt_tasten"))}
        for cc, farbe in TASTEN.items():
            aus[cc] = farbe if hell[cc] else skaliert(farbe, 0.15)
        farbe = SEITEN_FARBEN[min(self.blatt, len(SEITEN_FARBEN) - 1)]
        aus[SCHRITT_SEITE] = farbe if self.seiten() > 1 else skaliert(farbe, 0.15)   # lit when there is more than one page, the colour is the page
        if jetzt is not None:
            for i, bis in list(self.rot.items()):
                if bis > jetzt:
                    aus[i] = ROT
                else:
                    del self.rot[i]
        return aus
