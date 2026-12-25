# launchpad_player.py: the Launchpad Mini MK3 as the grid of the loop player (pure model; the loop is in launchpad.py).
#
# Layout (programmer mode, rows counted from the TOP):
#   pads          column = track 1..8, row = cell 1..8 (the top row is scene 1); a press starts the cell, on the playing cell it stops the track,
#                 on an empty cell nothing happens
#   right column  the scenes 1..8 (the whole row on all tracks); green while its row plays, dim white while a cell of the row is filled
#   top row       CC 91..98 = STOP of track 1..8; red while the track plays
# Colours: the 16 cell colours of s8_loopdeck.PALETTE; filled dim, playing full, waiting (start or stop) blinks, a cell a recording goes into is red
# (blinking while the recording waits for its turn).
# It shows while the large view of the player is open on the page, or pinned with the top right key (CC 98, free in SEQ mode) as long as no groove
# machine is in front. Pinned, CC 98 still is STOP of track 8 on a short press (sent on release); holding it HALTEN_S unpins.
# No device, no network.
import konsole
import s8_loopdeck

TRACKS, CELLS = konsole.PLAYER_TRACKS, konsole.PLAYER_CELLS
PIN = 98
OBEN = [PIN - TRACKS + 1 + i for i in range(TRACKS)]   # the top row, left to right: track 1..8
RECHTS = list(range(89, 18, -10))                     # right column, top to bottom: scene 1..8
HALTEN_S = 0.6                                        # a press of the pinned key this long unpins

DUNKEL = (0, 0, 0)
ROT = (127, 0, 0)
STOPP_AN, STOPP_AUS = (127, 0, 0), (16, 0, 0)
ANGEHEFTET = (24, 0, 40)
SZENE_SPIELT, SZENE_BELEGT = (0, 127, 0), (24, 24, 24)
OFFEN = ("wartet", "laeuft")                           # order states of GET /loopdeck/mitschnitt that hold a cell


def pad_index(zeile, spalte):
    """LED / note index of the pad of cell row `zeile` (1 = top) and track `spalte` (1 = left)."""
    return 10 * (9 - zeile) + spalte


def _farbe(z, f=1.0):
    try:
        farbe = s8_loopdeck.PALETTE[min(max(int(z.get("farbe", 0)), 0), len(s8_loopdeck.PALETTE) - 1)]
    except (TypeError, ValueError):
        farbe = s8_loopdeck.PALETTE[0]
    return tuple(int(c // 2 * f) for c in farbe)   # the palette is 0..255, the Launchpad takes 0..127


def _spielend(lauf):
    return None if lauf.get("verwaist") else lauf.get("zelle")


class PlayerRaster:
    def __init__(self):
        self.player = None       # `player` of GET /loopdeck/stand
        self.auftraege = []      # open recording orders of GET /loopdeck/mitschnitt
        self.angeheftet = False  # pinned in SEQ mode
        self._pin_seit = None    # time the pinned key went down

    def setze(self, player, auftraege):
        self.player, self.auftraege = player, auftraege or []

    def zeigt(self, ansicht_offen, maschine_vorn):
        """The large view always shows the player; the pin only while no machine is in front."""
        return ansicht_offen or (self.angeheftet and not maschine_vorn)

    def anheften(self):
        self.angeheftet, self._pin_seit = True, None

    def verlassen(self):
        self._pin_seit = None

    def halten(self, jetzt):
        """True once when the pinned key has been held long enough: unpinned."""
        if self._pin_seit is None or jetzt - self._pin_seit < HALTEN_S:
            return False
        self.angeheftet, self._pin_seit = False, None
        return True

    def _track(self, nr):
        try:
            return self.player["tracks"][nr - 1]
        except (TypeError, KeyError, IndexError):
            return None

    def druck(self, daten, jetzt):
        """[(path, body)] a message posts."""
        if len(daten) != 3:
            return []
        art, nr, wert = daten[0] & 0xF0, daten[1], daten[2]
        if art == 0xB0 and nr == PIN and self.angeheftet:   # short press = stop (on release), long press = unpin, player or not
            if wert:
                self._pin_seit = jetzt
                return []
            lang = self.halten(jetzt)
            seit, self._pin_seit = self._pin_seit, None
            return [("/loopdeck/stopp", {"track": OBEN.index(nr) + 1})] if self.player is not None and seit is not None and not lang else []
        if self.player is None:
            return []
        if art == 0x90 and wert and 11 <= nr <= 88 and 1 <= nr % 10 <= TRACKS:
            track, zelle = nr % 10, 9 - nr // 10
            t = self._track(track)
            if not t or zelle > len(t["zellen"]) or not t["zellen"][zelle - 1]:
                return []
            if _spielend(t.get("lauf") or {}) == zelle:
                return [("/loopdeck/stopp", {"track": track})]
            return [("/loopdeck/start", {"track": track, "zelle": zelle})]
        if art != 0xB0:
            return []
        if nr in RECHTS:
            return [("/loopdeck/szene", {"zeile": RECHTS.index(nr) + 1})] if wert else []
        if nr not in OBEN:
            return []
        return [("/loopdeck/stopp", {"track": OBEN.index(nr) + 1})] if wert else []

    def _aufnahmen(self, t):
        """{cell: order state} of the open recordings of track dict `t`: they fill its free cells in order."""
        frei = [i + 1 for i, z in enumerate(t["zellen"]) if not z]
        offen = [a for a in self.auftraege if a.get("track") == t["track"] and a.get("zustand") in OFFEN]
        return {zelle: a["zustand"] for zelle, a in zip(frei, offen)}

    def leds(self, jetzt):
        """{index: (r, g, b)} of the whole device."""
        aus = {pad_index(z, s): DUNKEL for z in range(1, 9) for s in range(1, 9)}
        aus.update({i: DUNKEL for i in OBEN + list(range(91, 99)) + RECHTS})
        if self.player is None:
            if self.angeheftet:
                aus[PIN] = ANGEHEFTET   # the way out of a dark pinned grid
            return aus
        an = int(jetzt * s8_loopdeck.BLINK_HZ * 2) % 2 == 0
        spielend, belegt = set(), set()
        for spalte, t in enumerate(self.player["tracks"][:TRACKS], 1):
            lauf = t.get("lauf") or {}
            spielt, wartend = _spielend(lauf), lauf.get("wartend")
            stoppt = bool(wartend) and wartend.get("zelle") is None
            aufnahmen = self._aufnahmen(t)
            for zeile, z in enumerate(t["zellen"][:CELLS], 1):
                i = pad_index(zeile, spalte)
                if zeile in aufnahmen:
                    aus[i] = ROT if an or aufnahmen[zeile] == "laeuft" else DUNKEL
                    continue
                if not z:
                    continue
                belegt.add(zeile)
                if (wartend and wartend.get("zelle") == zeile) or (stoppt and spielt == zeile):
                    aus[i] = _farbe(z) if an else _farbe(z, s8_loopdeck.DIMM)
                elif spielt == zeile:
                    aus[i] = _farbe(z)
                else:
                    aus[i] = _farbe(z, s8_loopdeck.DIMM)
            if spielt:
                spielend.add(spielt)
            ruhe = ANGEHEFTET if self.angeheftet and OBEN[spalte - 1] == PIN else STOPP_AUS
            aus[OBEN[spalte - 1]] = STOPP_AN if spielt else ruhe
        for zeile, cc in enumerate(RECHTS, 1):
            aus[cc] = SZENE_SPIELT if zeile in spielend else SZENE_BELEGT if zeile in belegt else DUNKEL
        return aus
