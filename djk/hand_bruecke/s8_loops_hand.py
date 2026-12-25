# s8_loops_hand.py: what a hand at the S8 does in the loops view (the loop player on a side): faders and dials with soft takeover, pads, mutes, knob
# layers, slices, the grid. A mixin of the bridge (pult_bruecke.Bruecke), which owns the state: loops, loopdeck, abholung, sicht. No device, no thread.
import s8_deckkeys
import s8_loopdeck


class LoopsHand:
    def haelfte_wechseln(self, d):
        """Show the other half of the player on side d. Every control of the side loses its pickup and picks up again on its new track."""
        for name in [n for n, a in self.abholung.items() if a.deck == d]:
            a = self.abholung.pop(name)
            self.loopdeck.vergessen(d, s8_loopdeck.track_von(self.loops[d], a.spur), a.feld)
        s8_loopdeck.haelfte_kippen(self.loops[d])

    def loops_regler(self, d, name, cc, v):
        """Loops view: a fader (CC 24..27) is the volume of track 1..4 of the side's half; an fx dial (CC 20..23) is the value of the side's knob
        layer (filter, EQ band or send) of the same tracks. Soft takeover: the control posts only once its value has reached or
        crossed the model value of the stand (s8_loopdeck.Abholung), per layer. Without a loop player nothing is posted."""
        stand = self.loopdeck.deck(d)
        if cc >= s8_loopdeck.CC_FADER:
            spur, feld = cc - s8_loopdeck.CC_FADER + 1, "fader_db"
        else:
            spur = cc - s8_loopdeck.CC_REGLER + 1
            gruppe, key = s8_loopdeck.schicht_feld(self.loops[d].schicht)
            feld = gruppe if key is None else f"{gruppe}:{key}"
        try:
            sp = stand["spuren"][spur - 1]
            modell = float(sp[feld]) if cc >= 24 else s8_loopdeck.modell_wert(sp, self.loops[d].schicht)
            kennung = (stand.get("gruppe_id"), sp.get("spur_id"))
            if modell is None:
                raise ValueError(feld)
        except (TypeError, KeyError, IndexError, ValueError):
            self.abholung.pop(name, None)
            return
        track = s8_loopdeck.track_von(self.loops[d], spur)
        ab = self.abholung.get(name)
        if ab is not None and ab.feld != feld:  # the layer changed: the knob has to pick up again
            self.loopdeck.vergessen(d, track, ab.feld)
            ab = None
        if ab is None:
            ab = self.abholung[name] = s8_loopdeck.Abholung(d, spur, feld)
        if ab.schritt(v, modell, kennung, self.jetzt()):
            self.loopdeck.regeln(d, track, feld, ab.wert(v))
        else:
            self.loopdeck.vergessen(d, track, feld)

    def loops_taste(self, d, note, shift):
        """A bridge-owned press in the loops view of side d: pads 20..27, fx buttons 31..34 (knob layer), buttons under the knobs
        35..38 (mutes; with SHIFT the layer's reset or kill), CAPTURE 49, FREEZE 16 (slice mode: pads jump to slices, on 1..4 pick
        the focus)."""
        befehle = []
        sicht = self.loops[d]
        if note == s8_deckkeys.NOTE_FREEZE:
            s8_loopdeck.freeze_umschalten(sicht)
        elif note in s8_loopdeck.FX_NOTEN:
            if s8_loopdeck.schicht_waehlen(sicht, note, shift):
                self.schicht_gewechselt(d)
        elif note in s8_loopdeck.ON_NOTEN and sicht.slice:  # slice mode: the buttons under the knobs pick the focus track
            s8_loopdeck.fokus_waehlen(sicht, s8_loopdeck.ON_NOTEN.index(note) + 1)
        elif note in s8_loopdeck.ON_NOTEN and shift:  # SHIFT + on_n: the layer's kill (LO/MID/HI), filter reset or send off
            try:
                sp = self.loopdeck.deck(d)["spuren"][s8_loopdeck.ON_NOTEN.index(note)]
            except (TypeError, KeyError, IndexError):
                sp = None
            befehle = [s8_loopdeck.schicht_druck(sicht, s8_loopdeck.ON_NOTEN.index(note) + 1, sicht.schicht, sp, self.loopdeck.streifen)]
        elif note in s8_loopdeck.ON_NOTEN:
            befehle = [s8_loopdeck.mute_befehl(sicht, s8_loopdeck.ON_NOTEN.index(note) + 1, self.loopdeck.deck(d), self.loopdeck.mute)]
        elif note in s8_loopdeck.PAD_NOTEN and sicht.slice:
            befehle = [s8_loopdeck.slice_befehl(sicht, s8_loopdeck.PAD_NOTEN.index(note) + 1, self.loopdeck.deck(d))]
        elif note in s8_loopdeck.PAD_NOTEN:
            befehle = [s8_loopdeck.pad_befehl(sicht, s8_loopdeck.PAD_NOTEN.index(note) + 1, shift, self.loopdeck.deck(d))]
        elif note == s8_deckkeys.NOTE_CAPTURE:
            befehle = [s8_loopdeck.capture_befehl(sicht, self.sicht[d].deck, self.loopdeck.deck(d))]
        for befehl in befehle:
            if befehl:
                self.loopdeck.senden(*befehl)

    def schicht_gewechselt(self, d):
        """The knob layer of side d changed: the dials (not the faders) lose their pickup and pick up again in the new layer."""
        for name in [n for n, a in self.abholung.items() if a.deck == d and a.feld != "fader_db"]:
            a = self.abholung.pop(name)
            self.loopdeck.vergessen(d, s8_loopdeck.track_von(self.loops[d], a.spur), a.feld)

    def raster_drehen(self, d, schritt):
        """Loops view: the loop encoder steps the grid (1/4 .. 4 bars). No loop player yet: nothing to change."""
        stand = self.loopdeck.deck(d)
        if not stand:
            return
        alt = self.loopdeck.raster or stand.get("raster")
        neu = s8_loopdeck.raster_drehen(alt, schritt)
        if neu != alt:
            self.loopdeck.raster = neu  # builds further turns on the request until the next poll
            self.loopdeck.senden("/loopdeck/raster", {"raster": neu})
