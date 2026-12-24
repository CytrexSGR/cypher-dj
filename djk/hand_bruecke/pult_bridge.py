#!/usr/bin/env python3
"""pult_bruecke: one MIDI source for the kern's hand_in, made from all hardware controllers of the DJ desk.

- Akai APC20 (class-compliant MIDI, channels 1..8) is forwarded unchanged, except while the main window shows PRODUCTION: then
  apc_production.py makes it the project mixer (channel 16 to the kern, bank and arm through the page server); while it shows SESSION,
  apc_session.py makes it the launch grid (/session/* routes), everything but the grid, scenes and Shift + arrows still goes the DJ console way.
  In the DJ console view the record arm keys record place n into track n of the loop player (apc_record.py).
- Launchpad Mini MK3 (launchpad.py): SEQ steps, groove machines and, with the large view open or pinned, the loop player grid (launchpad_player.py).
- Traktor Kontrol S8 (HID, no MIDI of its own) is read over usbfs (interface 5) and turned into MIDI on channels 9..15
  (layout in s8_map.py).
- Maschine MK2 (HID) is the Baukasten desk: group buttons pick a channel, encoders turn its graph knobs (mk2.py, via the
  page server like the tablet).
- LED messages from the kern (port "led") on channels 1..8 go back to the APC20; S8 pad LEDs follow the hot cues (see s8_leds); button LEDs are probed with --led-probe.

ALSA client "cypherdj-pult": port "hand" (out, -> kern hand_in), "led" (in, <- kern hand_led), "apc_ein", "apc_aus".
The bridge links its own "hand" port to cypherdj-kern:hand_in every few seconds (the kern only links the quelle_port it read
at start). Mapping in djk/config/controller/pult.json.

  pult_bridge.py            run (service)
  pult_bridge.py --monitor  also print every S8 event with its name (for checking the map by hand)
  pult_bridge.py --led-probe 0x80 --offsets 44-72 [--wert 127] [--sekunden 2.0]  light one LED byte at a time (service stopped)
  pult_bridge.py --probe-s8   five minutes at the S8, the screens lead: writes s8_keys.json and s8_leds.json (service stopped)
"""
import argparse
import functools
import json
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import alsa_seq  # noqa: E402
import nidrv  # noqa: E402
import s8_map as K  # noqa: E402
import s8_usb  # noqa: E402
import assignment as belegung  # noqa: E402
import deck_page as deck_seite  # noqa: E402
import device_access  # noqa: E402
import hand_link  # noqa: E402
import loopdeck_page as loopdeck_seite  # noqa: E402
import s8_loopdeck  # noqa: E402
import s8_deckkeys  # noqa: E402
import s8_desk  # noqa: E402
import s8_fx  # noqa: E402
import s8_view as s8_sicht  # noqa: E402
import s8_library  # noqa: E402
import s8_lights  # noqa: E402
import s8_places  # noqa: E402
import s8_takeover as s8_uebernahme  # noqa: E402
import lc3  # noqa: E402
import launchpad  # noqa: E402
import launchkey  # noqa: E402
import apc_production as apc_produktion  # noqa: E402
import apc_session  # noqa: E402
import apc_record  # noqa: E402
import konsole  # noqa: E402
import cue_licht  # noqa: E402

try:
    import mk2  # noqa: E402  (needs numpy and Pillow)
except ImportError as e:
    mk2 = None
    _MK2_FEHLER = e

try:
    import s8_display as s8_anzeige  # noqa: E402  (needs numpy and Pillow)
except ImportError as e:  # the controls work without the screens
    s8_anzeige = None
    _ANZEIGE_FEHLER = e

APC = "Akai APC20:0"
S8_PID = 0x1370
S8_IFACE = 5
ZAEHLER_JE_RASTE = 40  # screen encoder counts per relative step (no detents, see 02-UEBERGABE §2.4)
NUDGE_JE_UMDREHUNG = 1.0  # beats one turn of screen encoder 2 (1000 counts) moves a deck
ZOOM_BEATS = (8, 16, 32, 64)  # the waveform window of screen encoder 3: 2, 4, 8 or 16 bars
BAR_BEATS = 4  # a JUMP step with SHIFT
TEMPO_MIN, TEMPO_MAX = 60.0, 200.0  # POST /tempo takes these bpm
TEMPO_HOLD_S = 2.0  # while the TEMPO knob was turned this recently, the next detent counts from what it asked for
# the mixer channels of the S8 and their strips (FX keys)
MIXER_CHANNELS = {K.MIX[letter]: strip for letter, strip in s8_deckkeys.MIXER_STRIPS.items()}
PULT_JSON = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "config", "controller", "pult.json")


def pult_zeilen():
    """{(channel, CC): row path} of the continuous controls in pult.json."""
    with open(PULT_JSON, encoding="utf-8") as f:
        return {(e["nachricht"]["kanal"], e["nachricht"]["nr"]): e["ziel"] for e in json.load(f)["eintraege"]
                if e["nachricht"]["typ"] == "cc"}


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, file=sys.stderr, flush=True)


class Bruecke:
    log = staticmethod(log)

    def __init__(self, monitor=False):
        self.monitor = monitor
        self.seq = alsa_seq.Client(hand_link.CLIENT)
        self.p_hand = self.seq.port_out("hand")
        self.p_led = self.seq.port_in("led")
        self.p_apc_ein = self.seq.port_in("apc_ein")
        self.p_apc_aus = self.seq.port_out("apc_aus")
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.refusals = device_access.Refusals(log)  # one line for a device that is plugged in but cannot be opened
        self.deck = deck_seite.DeckSeite(log)  # hot cues and loop through the page server (not in the kern hand path yet)
        self.apc = apc_produktion.ApcProduktion(log, self.zum_apc, self.senden)  # the APC20 as the project mixer while the main window shows PRODUCTION
        # the APC20 as the launch grid while the main window shows SESSION (apc_session.py); the view comes from the PRODUCTION poll
        self.apc_session = apc_session.ApcSession(log, self.zum_apc, ansicht=lambda: self.apc.lage.get("ansicht"),
                                                  wiederhole=lambda: list(self.apc.dj_leds.values()))
        self.apc_record = apc_record.ApcRecord(log, self.zum_apc)   # the record arm keys record the places into the loop player (apc_record.py)
        self.loops = {1: s8_loopdeck.LoopSicht(0), 2: s8_loopdeck.LoopSicht(1)}  # loops view state per side; left starts on tracks 1..4
        self.strip_zeit = {}  # side -> time of the last needle-search jump
        self.strip_griff = {}  # side -> grip state while the strip holds the deck without SHIFT (bend or scratch)
        self.strip_sprung = {}  # side -> {"start", "gesendet"} while SHIFT + strip seeks
        self.loop_groesse = {d: 4 for d in range(1, konsole.PLAYERS + 1)}  # beats per deck, set by the loop encoder (ladder 1..64)
        self.sicht = {1: s8_sicht.Side(1), 2: s8_sicht.Side(2)}  # the place each screen shows, REMIX and FREEZE held (s8_view.py)
        self.rolls = {}  # (side, pad note) -> (deck, length) of the loop rolls held on the pads
        # shared with the screen loop; "ansicht" per side: "deck" = the place view of self.sicht, "loops" = the loop player
        self.stand = {"ansicht": {1: "deck", 2: "deck"}, "loop_groesse": self.loop_groesse, "sicht": self.sicht,
                      "zoom": {1: ZOOM_BEATS[2], 2: ZOOM_BEATS[2]},  # beats of the waveform window per side
                      "rolls": self.rolls}
        self.loopdeck = loopdeck_seite.LoopdeckSeite(log, self.stand["ansicht"], sichten=self.loops)  # loop player requests and stand
        self.stand["loopdeck"], self.stand["loops_sicht"] = self.loopdeck, self.loops  # the loops screen reads both
        self.library = s8_library.Library(log)  # search and load on a screen (s8_library.py)
        self.stand["library"] = self.library
        self.places = s8_places.Places(log, clock=self.transport_clock)  # pattern pads of a machine or SEQ deck (s8_places.py)
        self.stand["places"] = self.places
        self.fx = s8_fx.Fx(log, core=self.fx_core, clock=self.core_clock)  # the two beat FX units (s8_fx.py)
        self.stand["fx"] = self.fx
        self.tempo_nibble = K.tempo()          # (byte, shift) of the TEMPO knob in report 0x01; None until the probe named it
        self.tempo_asked = (None, 0.0)         # master tempo last asked for, and when
        self.fills = {}  # side -> the machine place whose fill its FREEZE holds
        self.analog_loops = set()  # analog rows (names) that went to the loop deck instead of MIDI since their view began
        self.gesendet = {}  # row name -> last 7-bit value sent as MIDI (or told to the core), since the S8 was claimed
        self.zeilen = pult_zeilen()
        self.analog_v7 = {}  # row name -> last 7-bit value (physical position of the control)
        self.abholung = {}  # row name -> s8_loopdeck.Abholung: soft takeover of a control in the loops view
        self.stand["abholung"] = self.abholung  # the loops screen marks controls that have not picked up
        self.keys = s8_deckkeys.DeskKeys()  # SYNC, stem mutes, held keys (s8_deckkeys.py)
        self.stand["keys"] = self.keys  # the screens mark SYNC and the muted stems
        self.desk = self.stand["desk"] = s8_desk.Desk(self.stand, log, told=self.ziele_neu)  # an empty deck: the hands work the place
        # lage/pegel from the screen loop, read by the LED loop
        self.uebernahme = s8_uebernahme.Uebernahme()  # mixer controls: they send only after they met the value the studio holds
        self.tasten = K.tasten()
        self.analog = K.analog()
        self.encoder = K.encoder()
        bekannt = {(b, m) for _, b, m, _, _ in self.tasten}
        self.frei_bits = {(b, 1 << i) for b in range(4, 26) for i in range(8)} - bekannt  # unmapped, for the monitor

    def senden(self, data):
        with self.lock:
            self.seq.send(self.p_hand, data)

    def zum_apc(self, data):
        with self.lock:
            self.seq.send(self.p_apc_aus, data)

    def led_vom_kern(self, data):
        """A kern LED message on channels 1..8 for the APC20: sent unless PRODUCTION or SESSION owns the grid."""
        if self.apc.vom_kern(bytes(data)) and not self.apc_session.haelt_zurueck(bytes(data)):
            with self.lock:
                self.seq.send(self.p_apc_aus, data)

    # -- S8 -------------------------------------------------------------------------------------------------------
    def s8_schleife(self):
        while not self.stop.is_set():
            dev = nidrv.find_ni(S8_PID)
            if not dev:
                time.sleep(2)
                continue
            try:
                t = nidrv.UsbfsTransport(dev, S8_IFACE, ep_in=0x84, ep_out=0x03, in_size=256)
            except (OSError, RuntimeError) as e:
                self.refusals.refused("S8", dev, e)
                time.sleep(5)
                continue
            self.refusals.opened(dev)
            log("S8: claimed", dev["path"], t.how)
            alt1, alt2, enc_alt, enc_rest = None, None, {}, {}
            self.gesendet.clear()
            self.uebernahme.neu()
            self.keys.claimed(self.jetzt())
            ende = threading.Event()
            try:
                usb = s8_usb.S8Usb(t, log)
                usb.senden(bytes([0xF3, 0x01]))  # Encdr: "Traktor mode" handshake that unlocks LED control (unverified)
                threading.Thread(target=s8_lights.run, args=(self, usb, ende), daemon=True).start()
                threading.Thread(target=self.s8_cue, args=(t, ende), daemon=True).start()
                for r in usb.berichte(self.stop):
                    if r[0] == 0x01 and len(r) >= 26:
                        alt1 = self.s8_tasten(r, alt1)
                    elif r[0] == 0x02 and len(r) >= 109:
                        alt2 = self.s8_analog(r, alt2, enc_alt, enc_rest)
            except OSError as e:
                log("S8: read ended:", e)
            finally:
                ende.set()
                t.close()
                self.release_all()
            time.sleep(1)

    def s8_cue(self, t, ende, hz=10.0):
        """The CUE lights of the S8 mixer follow the pre-listen switches of A to D."""
        alt = None
        while not ende.is_set() and not self.stop.is_set():
            regler = self.studio_regler()
            maske = None if regler is None else cue_licht.s8_maske(regler)
            if maske is not None and maske != alt:
                try:
                    t.set_feature(cue_licht.F4, cue_licht.s8_daten(maske))
                except OSError as e:
                    log("S8 CUE lights off:", e)
                    return
                if alt is None:
                    log("S8 CUE lights: running")
                alt = maske
            ende.wait(1.0 / hz)

    def apc_cue(self, hz=10.0, auffrischen_s=3.0):
        """The Solo/Cue lights of the APC20 in the DJ view: sent on change, and again now and then (a replug forgets them)."""
        alt, naechste, lage_ab = None, 0.0, 0.0
        while not self.stop.is_set():
            regler, jetzt = self.studio_regler(), time.monotonic()
            if regler is None and s8_anzeige is not None and jetzt >= lage_ab:   # without an S8 nobody else reads /lage
                lage_ab = jetzt + 0.5
                try:
                    regler = s8_anzeige.holen("/lage").get("regler") or {}
                except (OSError, ValueError):
                    regler = None
            if regler is not None:
                neu = cue_licht.apc_nachrichten(regler)
                if neu != alt or jetzt >= naechste:
                    alt, naechste = neu, jetzt + auffrischen_s
                    for m in neu:
                        self.led_vom_kern(m)
            self.stop.wait(1.0 / hz)

    def s8_tasten(self, r, alt):
        held = {name for name, b, m, _, note in self.tasten if note == K.NOTE_SHIFT and r[b] & m}
        shift = {13: "left_shift" in held, 14: "right_shift" in held}  # SHIFT held in this report
        pressed = shift[14] and not self.keys.shift.get(2)
        self.keys.shift.update({1: shift[13], 2: shift[14]})
        if pressed and self.stand["ansicht"].get(2) != "loops":  # the right third knob is the hall return now: say where it stands
            self.ziele_neu(2, {name for name, _, kanal, cc, _ in self.analog if (kanal, cc) == (K.SEITE["right"], s8_fx.CC_HALL_RETURN)})
        for name, b, m, kanal, note in self.tasten:
            jetzt = bool(r[b] & m)
            if alt is not None and jetzt == bool(alt[b] & m):
                continue
            if alt is None and not jetzt:
                continue  # first report: only report what is held
            if self.monitor:
                log("S8", name, "down" if jetzt else "up")
            if not jetzt and name in self.keys.held:   # the release of the note that went out, whatever view or SYNC say now
                self.senden(self.keys.held.pop(name))
                continue
            if kanal == K.GLOBAL:  # mixer centre keys and front switches: the notes of this channel are the solo rows of
                continue           # pult.json (spur/<n>/solo, meant for the APC20), so no note of them goes to the core
            if kanal in MIXER_CHANNELS and note in s8_fx.MIXER_KEYS:  # FX < > of a mixer channel: unit 1 or 2 on it
                if jetzt and alt is not None:
                    self.fx.toggle_channel(s8_fx.MIXER_KEYS[note], MIXER_CHANNELS[kanal])
                continue
            d = kanal - 12  # deck A left, B right
            modus = self.mode(d) if d in self.sicht else None   # the mixer channels have no side
            if belegung.faengt_ab(kanal, note, shift.get(kanal, False), modus, d in self.sicht and bool(self.desk.kind(d))):
                if note == s8_sicht.NOTE_REMIX:  # held: the pads are the scenes
                    self.sicht[d].scenes = jetzt
                elif note == s8_deckkeys.NOTE_FX_SELECT:  # held: the pads are the effect list
                    self.sicht[d].fx_list = jetzt and self.stand["ansicht"].get(d) != "loops"
                elif note == s8_deckkeys.NOTE_FREEZE and not (jetzt and self.stand["ansicht"].get(d) == "loops"):
                    self.freeze_halten(d, jetzt)  # held: the pads are rolls and jumps (in the loop player FREEZE switches slices)
                elif not jetzt:
                    if note == s8_loopdeck.FX_NOTEN[0]:
                        self.fx.release_on(d)
                    self.roll_los(d, note)
                    continue
                elif shift[kanal] and note in s8_sicht.NOTE_DISPLAY:  # SHIFT + a key around the screen: pre-listen of that place
                    self.note_down(name, s8_sicht.place_of_key(note), s8_sicht.NOTE_PFL)
                else:
                    self.bridge_key(d, note, shift[kanal])
            elif jetzt:
                self.note_down(name, kanal, note)
        if alt is not None:  # a held switch position at the claim is not a move: only changes set the crossfader side
            for strip, side in s8_deckkeys.switch_moves(alt, r):
                self.deck.crossfader_side(strip, side)
        if alt is not None and len(r) >= 38:  # touch strips: finger 1 left bytes 28/29, right 34/35 (both measured 2026-11-14)
            for d, b in ((1, 28), (2, 34)):
                pos, vorher = r[b] | r[b + 1] << 8, alt[b] | alt[b + 1] << 8
                if pos != vorher:
                    self.strip(d, pos, vorher, shift[12 + d])
        if alt is not None and self.tempo_nibble and self.jetzt() >= self.keys.quiet_until:
            b, sh = self.tempo_nibble
            schritt = ((r[b] >> sh & 15) - (alt[b] >> sh & 15) + 8) % 16 - 8
            if schritt:
                self.tempo_drehen(schritt, shift[13] or shift[14])
        if alt is not None and self.jetzt() >= self.keys.quiet_until:
            for d, b, sh in ((1, 1, 4), (2, 2, 4)):  # browse encoders: left byte 1 high nibble (measured), right byte 2 high
                schritt = ((r[b] >> sh & 15) - (alt[b] >> sh & 15) + 8) % 16 - 8   # (measured 2026-11-14)
                if not schritt:
                    continue
                art = self.mode(d)
                if art == "loops":  # loop player: the row pair
                    s8_loopdeck.paar_drehen(self.loops[d], schritt)
                elif self.library.is_open(d):  # the list: one row per detent, with SHIFT a page
                    self.library.scroll(d, schritt, page=shift[12 + d])
                elif art in s8_places.KINDS:  # more patterns than pads: the page
                    data = s8_places.pattern_data(self.stand.get("studio"), art, self.sicht[d].place)
                    self.places.turn(d, schritt, s8_places.pages(art, data))
                elif art in ("deck", "empty"):
                    self.library_open(d)
            for d, b, sh in ((1, 1, 0), (2, 2, 0)):  # loop encoders next to the small faders: left byte 1 low nibble
                # (measured 2026-11-14), right byte 2 low nibble (measured the same evening); 4-bit absolute, wrapping
                schritt = ((r[b] >> sh & 15) - (alt[b] >> sh & 15) + 8) % 16 - 8
                if not schritt:
                    continue
                if self.desk.kind(d):  # no track: the next four faders of the shown place
                    self.desk.turn(d, schritt)
                elif shift[12 + d] and self.stand["ansicht"].get(d) != "loops":
                    self.loop_schieben(d, schritt)
                elif self.stand["ansicht"].get(d) == "loops" or not self.desk.empty(self.sicht[d].deck):  # no track: dark ring
                    self.loop_drehen(d, schritt)
        if self.monitor and alt is not None:
            for b, m in self.frei_bits:
                if (r[b] ^ alt[b]) & m:
                    log("S8 unmapped bit", b, hex(m), "now", bool(r[b] & m))
            for b in (1, 2, 3):  # descriptor: 6 x 4-bit endless encoders (browse/loop?), never decoded so far
                for k, sh in ((0, 0), (1, 4)):
                    if ((r[b] >> sh) & 15) != ((alt[b] >> sh) & 15):
                        log("S8 nibble", b, "lo" if k == 0 else "hi", (alt[b] >> sh) & 15, "->", (r[b] >> sh) & 15)
            if len(r) >= 38:  # descriptor: 2 x (16-bit time + 2 x 16-bit finger) = touch strips left 26..31, right 32..37
                for seite, b in (("left", 28), ("right", 34)):
                    f1, f2 = r[b] | r[b + 1] << 8, r[b + 2] | r[b + 3] << 8
                    a1, a2 = alt[b] | alt[b + 1] << 8, alt[b + 2] | alt[b + 3] << 8
                    if (f1, f2) != (a1, a2):
                        log("S8 strip", seite, f1, f2)
        self.desk.follow()
        return bytes(r)

    def note_down(self, name, kanal, note):
        """Forward a key press as a note and remember the release it owes. PLAY and CUE go to the row of the side's deck, PLAY with
        SYNC on to the one on the downbeat."""
        if kanal in K.SEITE.values() and note in (s8_deckkeys.NOTE_PLAY, s8_deckkeys.NOTE_CUE):
            deck = self.sicht[kanal - 12].deck
            if self.desk.empty(deck):   # no track: the key is dark and sends nothing
                return
            if note == s8_deckkeys.NOTE_PLAY:   # a start that waits for the downbeat: screen and light say so
                self.keys.play_pressed(deck, int(self.deck_state(deck).get("status") or 0), self.stand.get("lage"), self.jetzt())
            note = self.keys.deck_note(deck, note)
        self.keys.held[name] = bytes([0x80 | (kanal - 1), note, 0])
        self.senden(bytes([0x90 | (kanal - 1), note, 127]))

    def release_all(self):
        """The S8 is gone: every key still held gets its release (a held CUE would keep previewing), REMIX and FREEZE are let go
        (a held roll ends)."""
        while self.keys.held:
            self.senden(self.keys.held.popitem()[1])
        for nr, side in self.sicht.items():
            side.scenes = side.fx_list = False
            self.freeze_halten(nr, False)
            self.library.close(nr)  # ends a pre-listening
            self.fx.release(nr)     # ends a held FX ON
        self.desk.forget()

    def mode(self, d):
        """What side d is right now: the loop player, its own deck, or the kind of the place its screen shows."""
        return s8_sicht.mode(self.sicht[d], self.stand.get("session"), self.stand["ansicht"].get(d) == "loops")

    def reference(self, d):
        """The track the library of side d goes by: the one on the other side's deck, else on its own; None without any."""
        decks = (self.stand.get("lage") or {}).get("decks", [])
        for deck in (self.sicht[3 - d].deck, self.sicht[d].deck):
            e = next((x for x in decks if x.get("deck") == deck), {})
            if e.get("material_id"):
                return {"letter": s8_sicht.LETTERS[deck - 1], "material": e["material_id"],
                        "bpm": (e.get("basis_bpm") or 0) * (e.get("faktor") or 1), "camelot": e.get("camelot")}
        return None

    def library_open(self, d):
        """The library of side d, to load onto the place its screen shows."""
        place = self.sicht[d].place
        self.library.open(d, place, s8_sicht.kind_of(self.stand.get("session"), place), self.reference(d))

    def transport_clock(self):
        """(transport beat or None while it stands, bpm, beats of a bar): a pattern change waits for the next bar."""
        studio, lage = self.stand.get("studio"), self.stand.get("lage") or {}
        bpm = float((lage.get("uhr") or {}).get("bpm") or 0)
        return (studio.projekt_beat(bpm) if studio else None), bpm, (lage.get("taktart") or [4, 4])[0]

    def fx_core(self):
        """What the core reports about the FX units, None while the screen loop has not read it."""
        studio = self.stand.get("studio")
        return studio.fx_state() if studio else None

    def core_clock(self):
        """(beat of the core's clock or None, bpm, beats of a bar): 1 BAR starts on the next downbeat of it."""
        studio, lage = self.stand.get("studio"), self.stand.get("lage") or {}
        bpm = float((lage.get("uhr") or {}).get("bpm") or 0)
        return (studio.beat_now() if studio else None), bpm, (lage.get("taktart") or [4, 4])[0]

    def tempo_drehen(self, schritt, shift):
        """TEMPO knob: the master tempo by 0.1 bpm a detent, with SHIFT by 1. The core ramps over one bar, so while the hand turns the
        last asked tempo counts, not the one the page still reports."""
        ziel, at = self.tempo_asked
        if ziel is None or self.jetzt() - at >= TEMPO_HOLD_S:
            ziel = float(((self.stand.get("lage") or {}).get("uhr") or {}).get("bpm") or 0)
        if not ziel:
            return
        ziel = round(min(TEMPO_MAX, max(TEMPO_MIN, ziel + schritt * (1.0 if shift else 0.1))), 1)
        self.tempo_asked = (ziel, self.jetzt())
        self.stand["tempo"] = (ziel, time.monotonic(), None)
        self.deck.tempo(ziel, lambda grund: self.stand.update(tempo=(ziel, time.monotonic(), grund)))

    def bridge_key(self, d, note, shift):
        """A press the bridge handles itself on side d (belegung.faengt_ab): the keys around the screen (show a place), HOTCUE and
        BACK (to the deck), DECK (loop player), pads (scenes while REMIX is held, hot cues on the deck: SHIFT deletes, an empty
        pad during a loop stores the loop; the patterns of a machine or SEQ deck), SHIFT + PLAY on such a place, LOOP, SYNC,
        SHIFT + CUE, the keys under the screen, the loop player's keys and the library's: BROWSE press or CAPTURE load, EDIT
        pre-listens, BACK goes up."""
        ansicht, sicht = self.stand["ansicht"][d], self.sicht[d]
        deck = sicht.deck
        if self.desk.key(d, note):  # the deck holds no track: PLAY and the ON keys are the shown place's, CUE, SYNC, LOOP dead
            return
        if note in (*s8_sicht.NOTE_DISPLAY, s8_sicht.NOTE_HOTCUE, 19):  # something else is chosen: the library closes
            self.library.close(d)
        if note in (*s8_sicht.NOTE_DISPLAY, s8_sicht.NOTE_HOTCUE, s8_sicht.NOTE_BACK):
            self.places.reset(d)
        if note == s8_deckkeys.NOTE_PLAY:  # arrives here only with SHIFT on a view of a place
            if self.mode(d) in s8_places.KINDS:  # a machine or SEQ deck starts or stops; on the other views the press is dead, so it
                self.places.play(d, self.mode(d), sicht.place)  # never stops the side's deck, which is not what is shown
        elif note in s8_sicht.NOTE_DISPLAY:  # show that place (the loop player closes)
            sicht.show(s8_sicht.place_of_key(note), self.stand.get("session"))
            self.ansicht_setzen(d, "deck")
            if sicht.deck != deck:  # the stem faders mean the other deck now, out of the loop player as well
                self.ziele_neu(d, {name for name, _, kanal, cc, _ in self.analog if kanal == 12 + d and cc >= s8_deckkeys.CC_STEM})
        elif note == s8_sicht.NOTE_BACK and self.library.is_open(d):
            self.library.back(d)
        elif note in (s8_sicht.NOTE_HOTCUE, s8_sicht.NOTE_BACK):
            self.ansicht_setzen(d, "deck")
            sicht.home()
        elif note in (15, s8_deckkeys.NOTE_LOOP_PRESS):
            if not self.desk.empty(deck):   # no track: LOOP is dark
                self.deck.loop(deck, self.loop_groesse[deck])
        elif note in (s8_deckkeys.NOTE_BROWSE_PRESS, s8_deckkeys.NOTE_CAPTURE) and self.library.is_open(d):
            self.library.press(d, self.stand.get("session"))
        elif note == s8_deckkeys.NOTE_EDIT:  # nothing without the library
            self.library.listen(d)
        elif note == 19:  # DECK: the loop player on and off; SHIFT in it: the other half
            if shift and ansicht == "loops":
                self.haelfte_wechseln(d)
            else:
                self.ansicht_setzen(d, "deck" if ansicht == "loops" else "loops")
        elif note == s8_deckkeys.NOTE_SYNC:
            self.keys.sync[deck] = not self.keys.sync[deck]
        elif note == s8_deckkeys.NOTE_CUE:  # arrives here only with SHIFT: to the start of the track
            if not self.desk.empty(deck):
                self.deck.to_start(deck)
        elif note in s8_loopdeck.PAD_NOTEN and sicht.scenes:
            self.loopdeck.senden(*s8_loopdeck.szene_befehl(self.loops[d], note - 19, shift))
        elif note in s8_loopdeck.PAD_NOTEN and sicht.fx_list:  # the effect list: pads 1..8, with SHIFT the effects after those
            self.fx.select(d, s8_loopdeck.PAD_NOTEN.index(note) + 1 + (len(s8_loopdeck.PAD_NOTEN) if shift else 0))
        elif note in s8_loopdeck.FX_NOTEN and ansicht != "loops":  # FX ON, FX HERE, 1 BAR; the fourth key does nothing
            nr = s8_loopdeck.FX_NOTEN.index(note)
            if nr == 0:
                self.fx.press_on(d)
            elif nr == 1:
                self.fx.here(d, sicht.place)
            elif nr == 2:
                self.fx.bar(d)
        elif note == s8_deckkeys.NOTE_FLUX:
            studio = self.stand.get("studio")
            if not self.desk.empty(deck) or studio and studio.slip_on(deck):  # no track: only off, the FLUX lamp is dark then
                self.deck.flux(deck, (lambda: studio.slip_changed(deck)) if studio else None)
        elif note == s8_deckkeys.NOTE_CAPTURE and ansicht != "loops":  # record the shown place (the loop player: its own CAPTURE)
            if self.mode(d) not in ("empty", "unknown") and self.stand.get("session") != s8_sicht.NO_PROJECT:
                self.loopdeck.aufnehmen(sicht.place, shift)
        elif note in s8_loopdeck.PAD_NOTEN and sicht.freeze and self.mode(d) == "deck":
            _, kind, beats = s8_deckkeys.HOLD_PADS[s8_loopdeck.PAD_NOTEN.index(note)]
            if kind == "roll":
                self.rolls[d, note] = (deck, beats)
                self.deck.roll(deck, beats)
            else:
                self.deck.spulen(deck, beats)
        elif ansicht == "loops":
            self.loops_taste(d, note, shift)
        elif note in s8_deckkeys.NOTES_UNDER_SCREEN:  # stem mute, with SHIFT solo, over the stem fader rows of the side
            if self.has_stems(deck) is False or s8_desk.deck_empty(self.stand.get("lage"), deck):
                return  # no stems, or no track at all: nothing would be heard, nothing lights
            nr = note - s8_deckkeys.NOTES_UNDER_SCREEN.start + 1
            for message in (self.keys.solo(deck, nr) if shift else self.keys.toggle_mute(deck, nr)):
                self.senden(message)
                self.overtaken(message)
        elif note in s8_loopdeck.PAD_NOTEN and self.mode(d) == "deck":  # a place view shows no hot cues, so its pads set none
            self.deck.hotcue(deck, note - 19, loeschen=shift, loop_laenge=self.loop_groesse[deck])
        elif note in s8_loopdeck.PAD_NOTEN and self.mode(d) in s8_places.KINDS:  # its patterns, eight per page
            index = self.places.page(d) * s8_places.PADS + s8_loopdeck.PAD_NOTEN.index(note)
            self.places.pad(d, self.mode(d), sicht.place, index)

    def has_stems(self, deck):
        """Whether the version loaded on `deck` carries stems; None while the screen loop does not know it."""
        studio = self.stand.get("studio")
        return studio.has_stems(deck) if studio else None

    def freeze_halten(self, d, on):
        """FREEZE held or let go on side d; on a machine place it is the fill; letting go ends the fill and the rolls held there."""
        self.sicht[d].freeze = on
        if on and self.mode(d) == "machine":
            self.fills[d] = self.sicht[d].place
            self.places.fill(d, self.fills[d], True)
        if not on:
            place = self.fills.pop(d, None)
            if place and place not in self.fills.values():  # the other side may hold the same one
                self.places.fill(d, place, False)
            for deck in {self.rolls.pop(k)[0] for k in [k for k in self.rolls if k[0] == d]}:
                self.deck.roll(deck, 0)

    def roll_los(self, d, note):
        """A pad was let go. When it was the roll that sounds, the roll still held on that deck comes back, else the roll ends."""
        active = next(reversed(self.rolls), None)
        gone = self.rolls.pop((d, note), None)
        if gone and active == (d, note):
            held = [beats for deck, beats in self.rolls.values() if deck == gone[0]]
            self.deck.roll(gone[0], held[-1] if held else 0)

    def loop_schieben(self, d, schritt):
        """SHIFT + loop encoder: the running loop of the side's deck moves on by its own length, or back."""
        deck = self.sicht[d].deck
        loop = self.deck_state(deck).get("loop")
        if loop:  # a jump drags a running loop along
            self.deck.spulen(deck, (loop.get("laenge") or 0) * (1 if schritt > 0 else -1))

    STRIP_MIN, STRIP_MAX = 20, 950  # finger values at the ends of the strip (measured left, 2026-11-14: 17..949); 0 = untouched
    STRIP_BEATS = 8                 # stopped deck without SHIFT: the whole strip scratches the track by 8 beats
    SEEK_BEATS = 64                 # SHIFT: the whole strip moves the track by 16 bars (relative, whole beats)
    BEND_MAX = 0.35                 # playing deck without SHIFT: at most 35 % faster/slower while the finger moves
    BEND_VOLL = 1500.0              # finger speed (counts/s; the strip is ~930 counts) that gives the full bend
    BEND_RUHE = 250.0               # below this the finger counts as still (the strip jitters by about 5 counts)
    BEND_TAU = 0.06                 # s, smoothing of the finger speed

    def strip(self, d, pos, vorher, shift):
        """Traktor (S8 QML, see s8-traktor-belegung.md 2): SHIFT + touch = track seek, here relative (Andreas 2026-11-14:
        the absolute needle search jumped too far to control; one count was about a beat). Without SHIFT a stopped deck is
        scratched (the finger holds and moves the track), a playing deck gets a tempo bend: moving the finger right
        speeds it up, left slows it down, in proportion to the finger speed; a still finger is normal speed. Both go
        through the audible drag (/deck/scrub); lifting the finger releases it."""
        g = self.strip_griff.get(d)  # grip without SHIFT: {"art", "start", "delta", "t", "pos", "v"}
        if not pos:
            sp = self.strip_sprung.pop(d, None)
            if sp and sp["ziel"] != sp["gesendet"]:  # the last beats the throttle held back
                self.deck.spulen(sp["deck"], sp["ziel"] - sp["gesendet"])
            if g:
                del self.strip_griff[d]
                self.deck.scrub(g["deck"], 0, g["delta"])
            return
        self.STRIP_MAX = max(self.STRIP_MAX, pos)
        self.STRIP_MIN = min(self.STRIP_MIN, pos)
        breite = self.STRIP_MAX - self.STRIP_MIN
        lage = self.stand.get("lage") or {}
        held = g or self.strip_sprung.get(d)  # a grip or a seek stays with the deck it began on
        nr = held["deck"] if held else self.sicht[d].deck
        deck = self.deck_state(nr)
        jetzt = time.monotonic()
        if shift and not g:  # relative seek: the finger's way from where it touched, in whole beats (the deck stays on the beat)
            s = self.strip_sprung.get(d)
            if s is None:
                s = self.strip_sprung[d] = {"start": pos, "gesendet": 0, "ziel": 0, "deck": nr}
                if deck.get("loop"):  # first touch: end a running loop, otherwise the kern drags it along
                    self.deck.loop(nr, 0)
            ziel = s["ziel"] = int(round((pos - s["start"]) / breite * self.SEEK_BEATS))
            if ziel != s["gesendet"] and jetzt - self.strip_zeit.get(d, 0.0) >= 0.05:  # at most ~20 jumps per second
                self.strip_zeit[d] = jetzt
                self.deck.spulen(nr, ziel - s["gesendet"])
                s["gesendet"] = ziel
            return
        if not g:
            if vorher:  # the finger came with SHIFT and SHIFT was let go: no grip until the next touch
                return
            art = "bend" if int(deck.get("status") or 0) >= 2 else "scratch"
            self.strip_griff[d] = {"art": art, "start": pos, "delta": 0.0, "t": jetzt, "pos": pos, "v": 0.0, "deck": nr}
            self.deck.scrub(nr, 1, 0.0)
            return
        if g["art"] == "scratch":
            g["delta"] = (pos - g["start"]) / breite * self.STRIP_BEATS
        else:
            dt = max(1e-3, jetzt - g["t"])
            v = (pos - g["pos"]) / dt
            g["v"] += (v - g["v"]) * min(1.0, dt / self.BEND_TAU)
            v = g["v"] if abs(g["v"]) >= self.BEND_RUHE else 0.0
            bend = max(-self.BEND_MAX, min(self.BEND_MAX, v / self.BEND_VOLL * self.BEND_MAX))
            bpm = float(deck.get("basis_bpm") or 0) * float(deck.get("faktor") or 0) or float((lage.get("uhr") or {}).get("bpm") or 128)
            beats_je_s = bpm / 60.0  # track beats per second at the deck's current speed
            g["delta"] += bend * beats_je_s * min(dt, 0.05)  # the extra beats the bend adds; a gap in reports adds nothing
        g["t"], g["pos"] = jetzt, pos
        self.deck.scrub(nr, 2, g["delta"])

    def jetzt(self):
        return time.monotonic()

    def deck_state(self, deck):
        """The deck as the strip and the PLAY light see it: its entry of /lage with status, tempo and factor of the newest
        /zustand/deck."""
        entry = next((z for z in (self.stand.get("lage") or {}).get("decks", []) if z.get("deck") == deck), {})
        studio = self.stand.get("studio")
        fields = studio.deck_fields(deck) if studio else None
        return dict(entry, **{k: fields[k] for k in ("deck", "status", "basis_bpm", "faktor") if k in fields}) if fields else entry

    def ansicht_setzen(self, d, neu):
        """Change the view of side d. Leaving the loops view sends nothing: the core is told where the faders and fx dials stand
        now, so their next move scales from there and nothing jumps. Only the rows of side d are touched."""
        a = self.stand["ansicht"]
        alt, a[d] = a[d], neu
        if neu != "loops":
            self.loops[d].slice = False  # slice mode ends with the loops view
        if alt == "loops" and neu != "loops":
            names = {name for name, _, kanal, _, _ in self.analog if kanal == 12 + d and name in self.analog_loops}
            for name in names:
                self.analog_loops.discard(name)
                self.abholung.pop(name, None)
            self.ziele_neu(d, names)

    def ziele_neu(self, d, names):
        """The controls `names` of side d mean other rows now (the loop player closed, or the side's deck changed). Their position
        counts as sent, so nothing goes out until they move, and the core is told that position for the new row."""
        rows = []
        for name, _, kanal, cc, _ in self.analog:
            v = self.analog_v7.get(name)
            if name not in names or v is None:
                continue
            self.gesendet[name] = v
            if cc >= s8_deckkeys.CC_STEM:
                cc = s8_deckkeys.stem_row(self.sicht[d].deck, cc - s8_deckkeys.CC_STEM + 1)[1]
            if (kanal, cc) in self.zeilen:
                rows.append((self.zeilen[kanal, cc], v))
        if rows:
            self.deck.stellung(rows)

    def wert_senden(self, kanal, cc, v):
        message = bytes([0xB0 | (kanal - 1), cc, v])
        self.senden(message)
        self.overtaken(message)

    def overtaken(self, message):
        """A control value went to the core over MIDI: a position of its row still on the way to the page server is older."""
        path = self.zeilen.get(((message[0] & 0x0F) + 1, message[1]))
        if path:
            self.deck.overtaken(path)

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

    LOOP_LEITER = [1, 2, 4, 8, 16, 32, 64]  # beats the page server accepts for a deck loop

    def loop_drehen(self, d, schritt):
        """Traktor's loop encoder: one detent halves/doubles the loop size; a running loop takes the new size.
        In the loops view it steps the grid instead."""
        if self.stand["ansicht"].get(d) == "loops":
            return self.raster_drehen(d, schritt)
        deck = self.sicht[d].deck
        size = self.loop_groesse[deck]
        i = self.LOOP_LEITER.index(size) if size in self.LOOP_LEITER else 2
        neu = self.LOOP_LEITER[max(0, min(len(self.LOOP_LEITER) - 1, i + (1 if schritt > 0 else -1)))]
        if neu != size:
            self.loop_groesse[deck] = neu
            self.deck.loop_groesse(deck, neu)

    def studio_regler(self):
        """The control rows the studio holds now (s8_uebernahme.studio_rows), None while unknown."""
        return s8_uebernahme.studio_rows(self.stand, time.monotonic())

    def s8_analog(self, r, alt, enc_alt, enc_rest):
        gesendet = self.gesendet
        self.desk.follow()   # before the positions are overwritten: the core is told where a fader stood
        for name, b, kanal, cc, art in self.analog:
            roh = r[b] | (r[b + 1] << 8)
            v = K.zu_7bit(roh, art)
            if kanal in (13, 14) and 20 <= cc <= 27:
                before, self.analog_v7[name] = self.analog_v7.get(name), v
                d = kanal - 12
                if self.stand["ansicht"].get(d) == "loops":  # loops view: track volume and filter, not MIDI
                    self.analog_loops.add(name)
                    self.fx.forget(d)
                    self.loops_regler(d, name, cc, v)
                    continue
                if cc >= s8_deckkeys.CC_STEM and self.desk.fader(d, name, cc - s8_deckkeys.CC_STEM, v, before):
                    continue  # the level of a shown machine or SEQ deck, not the stem row of an empty deck
                if cc >= s8_deckkeys.CC_STEM:  # a stem fader: the row of the side's deck
                    deck, n = self.sicht[d].deck, cc - s8_deckkeys.CC_STEM + 1
                    if self.keys.fader(deck, n, v):
                        continue  # the stem is muted: the move is held back until it is unmuted
                    cc = s8_deckkeys.stem_row(deck, n)[1]
                elif cc - s8_fx.CC_KNOB in s8_fx.KNOBS:  # WET, BEATS, parameter of the side's FX unit
                    if not (cc == s8_fx.CC_HALL_RETURN and d == 2 and self.keys.shift.get(d)):
                        self.fx.dial(d, cc - s8_fx.CC_KNOB, v)
                        continue
                    self.fx.forget(d, cc - s8_fx.CC_KNOB)  # the hall return (a MIDI row): as parameter it learns again
            if gesendet.get(name) == v:
                continue
            erster = name not in gesendet
            gesendet[name] = v
            reihe = s8_uebernahme.reihe(kanal, cc)
            if reihe:   # a mixer control sends only once the hand has met the value the studio holds (soft takeover)
                self.uebernahme.bewegt(name, reihe, v, self.studio_regler, functools.partial(self.wert_senden, kanal, cc),
                                       self.deck.stellung)
            elif alt is None and erster:
                continue  # first report after a start or a replug: a position nobody moved is not sent
            else:
                self.wert_senden(kanal, cc, v)
            if self.monitor and alt is not None:
                log("S8", name, roh, "->", v)
        if alt is None:  # after a start or a replug the core may hold older positions of the deck rows: its next move would jump
            for d in (1, 2):
                if self.stand["ansicht"].get(d) != "loops":   # there the faders are the loop player's; leaving it tells them
                    self.ziele_neu(d, {name for name, _, kanal, cc, _ in self.analog
                                       if kanal == 12 + d and 20 <= cc <= 27 and cc - s8_fx.CC_KNOB not in s8_fx.KNOBS})
        for name, b in self.encoder:
            pos = r[b] | (r[b + 1] << 8)
            if name not in enc_alt:
                enc_alt[name], enc_rest[name] = pos, 0
                continue
            d = (pos - enc_alt[name] + 500) % 1000 - 500
            enc_alt[name] = pos
            if not d or self.jetzt() < self.keys.quiet_until:
                continue
            seite = 1 if name.startswith("left") else 2
            nr = int(name[-1])
            dial = (None, "library", None) if self.library.is_open(seite) else s8_sicht.dials(self.mode(seite), self.sicht[seite].place)[nr - 1]
            if dial is None:  # nothing under this dial: the screen shows no word there
                enc_rest[name] = 0
                continue
            _, ziel, cc = dial
            if ziel == "nudge":  # fine nudge, one turn = 1 beat (one grip per turning)
                self.deck.nudge(self.sicht[seite].deck, d / 1000.0 * NUDGE_JE_UMDREHUNG)
                if self.monitor:
                    log("S8", name, "nudge counts", d)
                continue
            enc_rest[name] += d
            schritte = int(enc_rest[name] / ZAEHLER_JE_RASTE)
            if not schritte:
                continue
            enc_rest[name] -= schritte * ZAEHLER_JE_RASTE
            schritte = max(-63, min(63, schritte))
            if ziel == "library":  # SOURCE, BPM, KEY, PAGE
                self.library.dial(seite, nr, schritte)
            elif ziel == "loop":  # loop size of the deck, like the loop encoder next to the small faders
                self.loop_drehen(seite, schritte)
            elif ziel == "zoom":  # clockwise shows fewer bars
                zoom = self.stand["zoom"]
                zoom[seite] = ZOOM_BEATS[max(0, min(len(ZOOM_BEATS) - 1, ZOOM_BEATS.index(zoom[seite]) - schritte))]
            elif ziel == "jump":  # one step = 1 beat, with SHIFT 1 bar
                self.deck.spulen(self.sicht[seite].deck, schritte * (BAR_BEATS if self.keys.shift.get(seite) else 1))
            else:  # a row of the channel strip of the shown place (pult.json, relative, channel 13)
                self.senden(bytes([0xB0 | (K.SEITE["left"] - 1), cc, schritte & 0x7F]))
            if self.monitor:
                log("S8", name, ziel, "steps", schritte)
        if self.monitor and alt is not None:
            for i in range(17, 109, 2):
                if any(i == b or i == b + 1 for _, b, _, _, _ in self.analog):
                    continue
                if abs((r[i] | r[i + 1] << 8) - (alt[i] | alt[i + 1] << 8)) > 40:
                    log("S8 unmapped analog at", i, r[i] | r[i + 1] << 8)
        return bytes(r)

    def anzeige_schleife(self):
        if s8_anzeige is None:
            log("S8 screens off:", _ANZEIGE_FEHLER)
            return
        while not self.stop.is_set():
            dev = nidrv.find_ni(S8_PID)
            if not dev:
                time.sleep(2)
                continue
            try:
                a = s8_anzeige.Anzeige(dev, log)
            except (OSError, RuntimeError) as e:
                self.refusals.refused("S8 screens", dev, e)
                time.sleep(5)
                continue
            log("S8 screens: running")
            try:
                a.schleife(self.stop, self.stand)
            except OSError as e:
                log("S8 screens ended:", e)
            finally:
                a.close()
            time.sleep(1)

    def mk2_schleife(self):
        if mk2 is None:
            log("MK2 off:", _MK2_FEHLER)
            return
        while not self.stop.is_set():
            dev = nidrv.find_ni(0x1140)
            if not dev:
                time.sleep(2)
                continue
            try:
                p = mk2.Mk2Pult(dev, log)
            except (OSError, RuntimeError) as e:
                self.refusals.refused("MK2", dev, e)
                time.sleep(5)
                continue
            self.refusals.opened(dev)
            log("MK2: claimed", dev["path"])
            try:
                p.lauf(self.stop)
            except OSError as e:
                log("MK2: read ended:", e)
            time.sleep(1)

    # -- MIDI side ------------------------------------------------------------------------------------------------
    def verbinden(self):
        with self.lock:
            self.seq.connect_from(self.p_apc_ein, APC)
            self.seq.connect_to(self.p_apc_aus, APC)
        hand_link.link(self.p_hand, log)

    def launchpad_kwargs(self):
        """What the Launchpad needs for the loop player grid: the view of the page, the player of the one stand poll, the recordings."""
        return {"ansicht": lambda: self.apc.lage.get("ansicht"), "spieler": lambda: self.loopdeck.player,
                "auftraege": lambda: self.apc_record.auftraege, "gebraucht": lambda an: setattr(self.loopdeck, "launchpad", an)}

    def lauf(self):
        threading.Thread(target=self.s8_schleife, daemon=True).start()
        threading.Thread(target=self.anzeige_schleife, daemon=True).start()
        threading.Thread(target=self.mk2_schleife, daemon=True).start()
        threading.Thread(target=lc3.lauf, args=(self.stop, log), daemon=True).start()   # Launch Control 3: LEDs and display follow the learn table
        threading.Thread(target=launchpad.lauf, args=(self.stop, log), daemon=True, kwargs=self.launchpad_kwargs()).start()   # Launchpad Mini MK3
        threading.Thread(target=launchkey.lauf, args=(self.stop, log), daemon=True).start()   # Launchkey Mini MK4: RAWLINE play controller (launchkey.py)
        self.apc.starte(self.stop)   # APC20: DJ console or, while the main window shows PRODUCTION, the project mixer (apc_production.py)
        self.apc_session.starte(self.stop)   # ... or, while it shows SESSION, the launch grid (apc_session.py)
        self.apc_record.starte(self.stop, an=lambda: not self.apc.an())
        threading.Thread(target=self.apc_cue, daemon=True).start()
        naechste = 0.0
        while not self.stop.is_set():
            if time.monotonic() >= naechste:
                self.verbinden()
                naechste = time.monotonic() + 3.0
            with self.lock:
                ein = self.seq.receive()
            if not ein:
                time.sleep(0.001)
                continue
            for port, data in ein:
                if port == self.p_apc_ein:
                    if data and self.apc.an():
                        self.apc.vom_apc(bytes(data))
                        continue
                    try:
                        if data and self.apc_session.vom_apc(bytes(data)):
                            continue
                    except Exception as e:   # a malformed stand must not end the MIDI loop
                        log("APC20 session:", repr(e))
                        continue   # SESSION: grid, clip stop, scenes, stop all and Shift + arrows are taken; the rest goes the DJ console way
                    if data and self.apc_record.vom_apc(bytes(data)):
                        continue   # record arm: REC of the place (apc_record.py)
                    if data and (data[0] & 0x0F) < apc_record.SPALTEN:
                        if len(data) == 3 and data[0] & 0xF0 == 0x90 and data[2] and (data[0] & 0x0F) < konsole.PLAYERS and data[1] in (55, 56, 57):
                            d = (data[0] & 0x0F) + 1  # APC20 deck columns (the players): rows 3/4 = hot cue 1/2, row 5 = loop
                            (self.deck.loop(d) if data[1] == 57 else self.deck.hotcue(d, data[1] - 54))
                            continue
                        if len(data) == 3 and data[0] & 0xF0 in (0x80, 0x90) and (data[0] & 0x0F) < konsole.PLAYERS and data[1] in (55, 56, 57):
                            continue
                        self.senden(data)
                elif port == self.p_led and data and (data[0] & 0x0F) < apc_record.SPALTEN:
                    self.led_vom_kern(data)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--monitor", action="store_true", help="print every S8 event with its name")
    ap.add_argument("--led-probe", metavar="REPORT", help="light one LED report byte at a time (0x80, 0x81 or 0x82) and exit; "
                    "stop the cypherdj-pult unit first, it owns the S8")
    ap.add_argument("--offsets", help="with --led-probe: offsets such as 58,59,60,65-68 (default 44-72, or 44-56 for 0x82)")
    ap.add_argument("--wert", type=int, default=127, help="with --led-probe: byte value (default 127)")
    ap.add_argument("--sekunden", type=float, default=2.0, help="with --led-probe: seconds per offset (default 2.0)")
    ap.add_argument("--probe-s8", action="store_true", help="find the keys, dials and lights of the S8 by asking at the device, "
                    "at most five minutes, nothing goes to the studio; stop the cypherdj-pult unit first")
    a = ap.parse_args()
    # a test instance never owns the desk (the unit is production only: page 47300, kern cypherdj-kern)
    if a.led_probe is None and not alsa_seq.echte_geraete_erlaubt():
        log("CYPHERDJ_INSTANZ is a test instance: the desk bridge stays with the production instance (opt in with CYPHERDJ_ECHTE_GERAETE=1)")
        sys.exit(3)
    if a.probe_s8:
        if s8_anzeige is None:
            ap.error(f"the probe needs the screens: {_ANZEIGE_FEHLER}")
        import s8_probe
        sys.exit(s8_probe.run(log))
    if a.led_probe is not None:
        import s8_led
        try:
            bericht = int(a.led_probe, 0)
            offsets = s8_led.probe_offsets(a.offsets or ("44-56" if bericht == 0x82 else "44-72"))
            s8_led.einzel_bericht(bericht, offsets[0], a.wert)
        except ValueError as e:
            ap.error(str(e))
        sys.exit(s8_led.probe_lauf(log, bericht, offsets, a.wert, a.sekunden))
    belegung.schreibe(belegung.DATEI)  # the register lists these controls (they are in no mapping file)
    b = device_access.wait_for_sequencer(lambda: Bruecke(monitor=a.monitor), log)
    log("cypherdj-pult up, ALSA client", b.seq.id)
    hand_link.unplug_when_stopped()
    try:
        b.lauf()
    except KeyboardInterrupt:
        pass
    finally:
        b.stop.set()
        hand_link.unplug()


if __name__ == "__main__":
    main()
