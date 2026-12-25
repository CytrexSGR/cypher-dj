# launchkey.py: the Novation Launchkey Mini MK4 25 (USB 1235:0141, ALSA client "Launchkey Mini MK4 25": port 0 MIDI In, port 1 DAW In) as the PLAY controller of a
# RAWLINE or LOWLINE (one-voice bass machines). Device doc: docs/controller/launchkey-mini-mk4.md (measured, from the guide, not seen).
#
# While a pattern machine (RAWLINE, LOWLINE) is in front (GET /maschine/vorn) the bridge puts the unit into DAW mode (9F 0C 7F, feature controls 9F 0B 7F, pad mode
# B6 1D 02, encoder mode B6 1E 02): the 16 pads are the 16 pattern slots (guide: notes 96..103 top row, 112..119 bottom row, channel 1; RGB LEDs by SysEx), Play on the
# DAW port is machine start and stop, Record on the DAW port is the live recorder REC of the unit in front. The eight knobs are fixed on the acid knobs by the
# factory presets werk/launchkey-mini-mk4/<graph>.json (generated from the panel description by build_pages.py --launchkey) and named by the `short` labels of the panel; in DAW (plugin) mode the guide has them on channel 16 of the DAW port, so the bridge sends their values
# back there (pickup) for a controller place that sits on the DAW port, and names them on the display. With anything else in front (a drum machine, the rack, no
# machine) the unit is put back to standalone (9F 0C 00): its drum pads and the existing pad map on MIDI In work as before; Record there is CC 117 on channel 16.
# The keys play the instrument through the kern (controller place). When a step is selected on the Launchpad (shared.py) a key also sets the note of that step.
# MIDI Clock and the realtime Start/Stop of the unit are ignored here; the kern's controller path reads only 3-byte notes and CCs (core/src/core_hand.cpp), so
# neither moves tempo or transport.
# Presses act through the page server as Andreas' hand (header x-djk-quelle: andreas, like launchpad.py).
# Throws (DAW mode only): the button right of the upper pad row (CC 104) held = the machine in front is in the dub echo, the one below it
# (CC 105) the spring; the release lets the tail ring on (throw_keys.py, the dub desk).
import json
import os
import sys
import time
import urllib.request
from pathlib import Path

import alsa_seq
import konsole
import lc3
import throw_keys
from shared import GETEILT
from page_url import SEITE  # CYPHERDJ_SEITE, else the page of CYPHERDJ_INSTANZ, else the production page

GERAET_MIDI = "Launchkey Mini MK4 25:0"
GERAET_DAW = "Launchkey Mini MK4 25:1"
KOPF = bytes([0xF0, 0x00, 0x20, 0x29, 0x02, 0x13])   # Mini SKU
MASCHINEN = ("rawline", "lowline", "takt16", "rb338", "frei")   # machines whose pads are pattern slots (every groove machine)
# A key sets the note of the selected step when the STEP KEYS switch is on (GET /maschine/vorn `schritt_tasten`) and the unit in front has a step model
# (`modell`: rawline, lowline, rb, takt; null = none). The server decides per unit; there is no list of types here.

PADS = list(range(96, 104)) + list(range(112, 120))   # DAW layout, channel 1: slot n = PADS[n - 1] (top row 1..8, bottom row 9..16)
CC_PLAY, CC_REC = 115, 117
CC_THROW = {104: "echo", 105: "spring"}              # the two buttons right of the pads (DAW mode, channel 1; programmer's reference)
ENCODER = range(21, 29)                               # plugin-mode encoders on the DAW port, channel 16 (absolute)
DAW_KANAL = 16
NAMEN = ["CUTOFF", "RESO", "ENV MOD", "DECAY", "ACCENT", "GATE", "SLIDE T", "VOLUME"]   # FALLBACK names (the acid knobs of the RAWLINE preset, in knob order); the names come from the panel `short` labels, see namen_aus_panel
NAMEN_TAKT = ["CUTOFF", "RESO", "ENV DEPTH", "F.DECAY", "AMP DEC", "TUNE", "DRIVE", "VOLUME"]   # the TAKT voice preset (werk/launchkey-mini-mk4/takt-stimme.json)
NAMEN_LOWLINE = ["CUTOFF", "RESO", "ENV MOD", "DECAY", "DRIVE", "AMP DEC", "SUB", "VOLUME"]   # the same for the LOWLINE preset (werk/launchkey-mini-mk4/lowline-stimme.json)
DJK = Path(__file__).resolve().parents[1]
PANEELE = DJK / "instruments" / "modular_dsp" / "paneele"                       # the shipped panels: the `short` labels of the description (ADR 046)
WERK_LK = DJK / "ui" / "areas" / "controller" / "werk" / "launchkey-mini-mk4"   # the presets that say which knob Knob 1..8 drives
SCHEMAS = DJK / "instruments" / "modular_dsp" / "schemas"                       # the box schema library: a panel written with JSON only gets its `short` labels from there (ADR 047)
ANZEIGE_BEI_BEWEGUNG = 0x40 | 4                       # show on change, arrangement 4: name and numeric value
ANZEIGE_MIT_TEXT = 0x40 | 1                           # show on change, arrangement 1: name (field 0) and TEXT value (field 1), ADR 048
SCHNELL_S = 0.3                                       # the round that asks the page server while an encoder moved lately (the value text follows the project)
SCHNELL_BIS_S = 3.0

DUNKEL = (3, 3, 3)
BELEGT = (0, 28, 70)
SPIELT = (0, 127, 20)
WARTEND = (127, 90, 0)
EDIT = (110, 110, 110)
SCHWARZ = (0, 0, 0)


# -- messages ---------------------------------------------------------------------------------------------------------------------------
def daw_modus(an):
    return bytes([0x9F, 0x0C, 0x7F if an else 0x00])


def daw_einrichten():
    """After DAW mode on: feature controls (pad and encoder LEDs under our control), DAW pad layout, plugin encoder mode."""
    return [bytes([0x9F, 0x0B, 0x7F]), bytes([0xB6, 0x1D, 0x02]), bytes([0xB6, 0x1E, 0x02])]


def pad_rgb(note, farbe):
    return KOPF + bytes([0x01, 0x43, note & 0x7F]) + bytes(max(0, min(127, c)) for c in farbe) + bytes([0xF7])


def anzeige_konfig(ziel, konfig):
    return KOPF + bytes([0x04, ziel & 0x7F, konfig & 0x7F, 0xF7])


def anzeige_text(ziel, feld, text):
    sauber = bytes(c if 0x20 <= c <= 0x7E else 0x3F for c in text.encode("ascii", "replace")[:18])
    return KOPF + bytes([0x06, ziel & 0x7F, feld & 0x7F]) + sauber + bytes([0xF7])


def namen_von(v):
    """The knob names of the preset that follows the unit in front (its sound graph `klang`, else the machine type); [] where no preset binds the knobs
    (an RB-338 unit has no bk knobs: its sound parameters are cell values, not learnable rows)."""
    schluessel = (v or {}).get("klang") or (v or {}).get("typ")
    return namen_liste(schluessel)


def _graph_von(schluessel):
    """The graph whose preset and panel name the knobs for the preset key `schluessel` (a TAKT track on a sample graph tk-<cutid> has the takt voice panel)."""
    if not isinstance(schluessel, str):
        return None
    if schluessel.startswith("tk-"):
        return "takt-stimme"
    return {"rawline": "rawline-stimme", "lowline": "lowline-stimme"}.get(schluessel, schluessel)


_NAMEN_ZWISCHEN = {}


def _stand(pfad):
    try:
        return os.stat(pfad).st_mtime_ns
    except OSError:
        return None


def _beschrieben(panel, graph):
    """The panel as the generic resolver describes it (ADR 047): a panel whose sections name box schemas carries no `short` itself, the library gives it. A panel without
    `schema`, or a machine where the resolver cannot be loaded, is read as it is."""
    if not any(isinstance(s, dict) and "schema" in s for s in panel.get("sections", [])):
        return panel
    try:
        modular = str(DJK / "instruments" / "modular_dsp")
        if modular not in sys.path:
            sys.path.append(modular)
        import element_fields as element_felder
        return element_felder.beschreibe_generisch(panel, graph)[0]
    except Exception:   # noqa: BLE001 - a broken library must not stop the bridge: the names fall back to the lists
        return panel


def namen_aus_panel(graph):
    """The display names of Knob 1..8 of `graph`: the `short` label of the panel control that the preset's n-th knob binds (ADR 046, role `play`), or None when
    the preset or the panel is missing or a knob has no short. Cached by the file times, so a changed panel is read once, not on every tick."""
    if not isinstance(graph, str) or not graph.replace("-", "").replace("_", "").isalnum():
        return None
    panel, preset = Path(PANEELE) / f"{graph}.json", Path(WERK_LK) / f"{graph}.json"
    stand = (str(panel), str(preset), _stand(panel), _stand(preset), _stand(SCHEMAS / f"{graph}.json"), _stand(SCHEMAS / "elemente.json"))
    if stand in _NAMEN_ZWISCHEN:
        return _NAMEN_ZWISCHEN[stand]
    namen = None
    try:
        kurz = {}
        for s in _beschrieben(json.loads(panel.read_text()), graph)["sections"]:
            for c in s["controls"]:
                p = (c.get("bind") or {}).get("param") if isinstance(c.get("bind"), dict) else None
                if isinstance(p, str) and p[:1] == "k" and p[1:].isdigit() and isinstance(c.get("short"), str) and c["short"]:
                    kurz.setdefault(int(p[1:]), c["short"])
        eintraege = sorted(((int(e["regler"].split()[-1]), e["knopf"]) for e in json.loads(preset.read_text())["eintraege"] if e["regler"].startswith("Knob ")))
        liste = [kurz.get(k) for _n, k in eintraege]
        if liste and all(liste):
            namen = liste
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        namen = None
    _NAMEN_ZWISCHEN.clear()   # one entry per file state is enough: the bridge asks for the unit in front
    _NAMEN_ZWISCHEN[stand] = namen
    return namen


def namen_liste(schluessel):
    """The names of the eight knobs for the preset key `schluessel`: the `short` labels of the panel (namen_aus_panel); for a graph whose panel or preset does not
    give them the hard-coded lists of the three voices (the fallback); [] for anything else."""
    graph = _graph_von(schluessel)
    namen = namen_aus_panel(graph)
    if namen:
        return list(namen)
    if graph == "takt-stimme":
        return NAMEN_TAKT
    if graph == "lowline-stimme":
        return NAMEN_LOWLINE
    if graph == "rawline-stimme":
        return NAMEN
    return []


def namen_nachrichten(typ="rawline"):
    """The display messages for the knob names of preset key `typ`; a key without a preset gives blank names, so the labels of the unit before do not stay."""
    namen = namen_liste(typ) or [""] * len(ENCODER)
    aus = []
    for i, n in enumerate(namen):
        aus += [anzeige_konfig(ENCODER[i], ANZEIGE_BEI_BEWEGUNG), anzeige_text(ENCODER[i], 0, n)]
    return aus


def namen_schluessel(v):
    """The preset key the names of the unit in front follow (the same one namen_von reads)."""
    return (v or {}).get("klang") or (v or {}).get("typ")


def pad_nachrichten(neu, alt):
    """RGB SysEx for the pads whose colour changed ({note: rgb})."""
    return [pad_rgb(n, c) for n, c in sorted(neu.items()) if alt.get(n) != c]


# -- reading the device -----------------------------------------------------------------------------------------------------------------
def lese_daw(daten):
    """('pad', slot) on a pad press, ('play',), ('rec',) on a press (value above 0), else None. Releases, aftertouch, clock and everything else are None."""
    if len(daten) != 3:
        return None
    s, a, b = daten[0] & 0xF0, daten[1], daten[2]
    if (daten[0] & 0x0F) != 0:
        return None
    if s == 0x90 and b > 0 and a in PADS:
        return ("pad", PADS.index(a) + 1)
    if s == 0xB0 and b > 0 and a == CC_PLAY:
        return ("play",)
    if s == 0xB0 and b > 0 and a == CC_REC:
        return ("rec",)
    return None


def read_throw(daten):
    """(cc, down) for a throw button on the DAW port, else None. Unlike lese_daw it reports the release too."""
    if len(daten) != 3 or daten[0] != 0xB0 or daten[1] not in CC_THROW:
        return None
    return daten[1], daten[2] > 0


def lese_midi(daten):
    """('taste', note) on a key press (note on, velocity above 0, any channel but 10 = the drum pads), ('rec',) for Record in standalone (CC 117 on channel 16).
    Clock (F8), Start/Stop (FA FB FC) and the rest are None."""
    if len(daten) != 3:
        return None
    s, a, b, k = daten[0] & 0xF0, daten[1], daten[2], daten[0] & 0x0F
    if s == 0x90 and b > 0 and k != 9:
        return ("taste", a)
    if s == 0xB0 and k == 15 and a == CC_REC and b > 0:
        return ("rec",)
    return None


def encoder_wert(daten):
    if len(daten) != 3 or (daten[0] & 0xF0) != 0xB0 or daten[1] not in ENCODER:
        return None
    return daten[1], daten[2]


# -- knob values back (same scheme as lc3.py, other numbers) -----------------------------------------------------------------------------
def platz_von(lernen):
    """The controller place whose port is the DAW port of the Launchkey, or None (GET /lernen `controller`)."""
    for c in lernen.get("controller") or []:
        port = str(c.get("port", ""))
        if "Launchkey" in port and "DAW" in port:
            return c.get("platz")
    return None


def _drin(z, platz):
    return (z.get("platz", 1) == platz and z.get("kanal") in (DAW_KANAL, 0) and z.get("nr") in ENCODER
            and z.get("typ", "cc") == "cc" and z.get("art", "absolut") == "absolut")


def werte(lernen, platz):
    """{CC: 0..127} from the current values of the knobs the encoders of `platz` drive."""
    aus = {}
    for z in lernen.get("zuordnungen") or []:
        w = z.get("wert")
        if _drin(z, platz) and not isinstance(w, bool) and isinstance(w, (int, float)):
            aus[z["nr"]] = max(0, min(127, int(w * 127 + 0.5)))
    return aus


def wert_texte(lernen, platz):
    """{encoder CC: printed value} for the encoders of `platz` whose assignment carries a non-empty `text` (GET /lernen, ADR 048): the display shows it instead of 0..127.
    No text: nothing, the display keeps the number. The last assignment of a CC decides."""
    aus = {}
    for z in lernen.get("zuordnungen") or []:
        if not _drin(z, platz):
            continue
        aus.pop(z["nr"], None)
        t = z.get("text")
        if isinstance(t, str) and t.strip():
            aus[z["nr"]] = t
    return aus


def text_nachrichten(texte, alt, namen):
    """The display messages that turn the value texts `alt` into `texte` (wert_texte() answers): an encoder with a text is set up as arrangement 1 (name + text), one
    that lost it as arrangement 4 again (name + number); the name comes from the preset list `namen` (the configuration resets the fields). Only the text moved: the value
    field alone."""
    aus = []
    for i, cc in enumerate(ENCODER):
        t, a = texte.get(cc), alt.get(cc)
        if t == a:
            continue
        if (t is None) == (a is None):
            aus.append(anzeige_text(cc, 1, t))
            continue
        aus += [anzeige_konfig(cc, ANZEIGE_BEI_BEWEGUNG if t is None else ANZEIGE_MIT_TEXT), anzeige_text(cc, 0, namen[i] if i < len(namen) else "")]
        if t is not None:
            aus.append(anzeige_text(cc, 1, t))
    return aus


def stellungen(lernen, platz, gesendet):
    return [{"pfad": z["pfad"], "wert": gesendet[z["nr"]] / 127} for z in lernen.get("zuordnungen") or []
            if _drin(z, platz) and z["nr"] in gesendet and isinstance(z.get("pfad"), str)]


def wert_nachrichten(soll, geraet, bewegt, jetzt, ruhe=lc3.RUHE_S):
    aus = []
    for cc in sorted(soll):
        if geraet.get(cc) == soll[cc] or jetzt - bewegt.get(cc, float("-inf")) < ruhe:
            continue
        aus.append((cc, bytes([0xB0 | (DAW_KANAL - 1), cc, soll[cc]])))
    return aus


# -- the logic (no device, no network) ---------------------------------------------------------------------------------------------------
def daw_gewollt(v):
    return bool(v) and v.get("typ") in MASCHINEN


def pad_farben(v, slot):
    """{pad note: rgb}: empty dark, filled dim blue, playing green, pending yellow, the slot being edited white (unless it plays)."""
    if not daw_gewollt(v):
        return {n: SCHWARZ for n in PADS}
    belegt = v.get("belegt") or []
    spielt, wartend = v.get("muster"), v.get("wartend")
    aus = {}
    for i, n in enumerate(PADS, start=1):
        if spielt == i:
            aus[n] = SPIELT
        elif wartend == i:
            aus[n] = WARTEND
        elif i == slot:
            aus[n] = EDIT
        else:
            aus[n] = BELEGT if i <= len(belegt) and belegt[i - 1] else DUNKEL
    return aus


class Hand:
    """What a press does. `post(pfad, koerper)` talks to the page server (raises OSError / ValueError); `log` is the bridge log."""

    def __init__(self, post, log, geteilt=GETEILT, throws=None):
        self.post, self.log, self.geteilt = post, log, geteilt
        self.v = None
        self.throws = throws or throw_keys.Silent()

    def setze_vorn(self, v):
        self.v = v
        self.geteilt.vorn(v.get("platz") if daw_gewollt(v) else None, v.get("nr") if daw_gewollt(v) else None)

    def _post(self, pfad, koerper):
        try:
            return self.post(pfad, koerper)
        except (OSError, ValueError) as e:   # urllib.error.HTTPError is an OSError
            self.log("Launchkey:", pfad, "refused or not sent:", e)
            return None

    def slot(self):
        return self.geteilt.slot(self.v)

    def _einheit(self):
        return self.v.get("nr") or 1

    def _laeuft(self):
        """The unit in front plays or has a launch pending (a pending stop is 0, not None)."""
        return self.v.get("muster") is not None or self.v.get("wartend") is not None

    def daw(self, daten):
        """A message from the DAW port (pads, Play, Record, throw buttons; knob moves are read elsewhere)."""
        t = read_throw(daten)
        if t is not None:
            cc, down = t
            if not down:
                self.throws.up(cc)
            elif self.v and daw_gewollt(self.v):
                self.throws.down(cc, CC_THROW[cc], konsole.PLACE_LETTERS[self.v["platz"] - 1])
            return
        p = lese_daw(daten)
        if p is None or not self.v:
            return
        platz = self.v.get("platz")
        if p[0] == "rec":
            self._post("/maschine/aufnahme_taste", {"aktion": "rec"})
        elif not daw_gewollt(self.v):
            return
        elif p[0] == "pad":
            self.geteilt.waehle_slot(p[1])
            belegt = self.v.get("belegt") or []
            if p[1] <= len(belegt) and belegt[p[1] - 1]:   # a filled slot launches (an empty one is only chosen for editing, like the pattern keys of the housing)
                self._post("/maschine/start", {"platz": platz, "muster": p[1], "spur": self._einheit()})   # the unit in front only, like the pattern keys of its housing
        elif p[0] == "play":
            slot = self.slot()
            if self._laeuft():
                self._post("/maschine/stopp", {"platz": platz, "spur": self._einheit()})   # also cancels a pending launch
            elif slot <= len(self.v.get("belegt") or []) and self.v["belegt"][slot - 1]:
                self._post("/maschine/start", {"platz": platz, "muster": slot, "spur": self._einheit()})
            # an empty edit slot: the housing disables its start key there, so nothing happens

    def midi(self, daten, daw_an):
        """A message from the MIDI In port: a key sets the note of the selected step; Record counts there only while the unit is standalone."""
        p = lese_midi(daten)
        if p is None:
            return
        if p[0] == "rec":
            if not daw_an:
                self._post("/maschine/aufnahme_taste", {"aktion": "rec"})
        elif p[0] == "taste" and self.v and self.v.get("schritt_tasten") is True and self.v.get("modell"):
            z = self.geteilt.ziel(self.v)
            if z:
                if self._post("/maschine/schritt_aendern", {"platz": z[0], "slot": z[1], "schritt": z[2], "art": "ton", "ton": p[1], "spur": z[3]}) is None:
                    self.geteilt.verwirf_schritt(z[2])   # refused: the step stays as it was, do not keep it selected


# -- network ----------------------------------------------------------------------------------------------------------------------------
def hole_vorn():
    return holen("/maschine/vorn")


def holen(pfad, timeout=0.5):
    req = urllib.request.Request(SEITE + pfad, headers={"x-djk-quelle": "andreas"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read() or b"null")


def schreibe(pfad, koerper):
    req = urllib.request.Request(SEITE + pfad, data=json.dumps(koerper).encode(), method="POST",
                                 headers={"content-type": "application/json", "x-djk-quelle": "andreas"})
    with urllib.request.urlopen(req, timeout=2.0) as r:
        return json.loads(r.read() or b"null")


class AlsaGeraet:
    """The device over ALSA: messages out on the DAW port, in from both ports (told apart by the input port)."""

    def __init__(self):
        self.seq = alsa_seq.Client("cypherdj-launchkey")
        self.aus = self.seq.port_out("daw")
        self.ein_midi = self.seq.port_in("midi_ein")
        self.ein_daw = self.seq.port_in("daw_ein")

    def da(self):
        """'new' when the device was (re)connected just now, 'kept' while it stays, None when it is absent."""
        z = self.seq.connect_to_state(self.aus, GERAET_DAW)
        if z == "new":
            self.seq.connect_from(self.ein_daw, GERAET_DAW)
            self.seq.connect_from(self.ein_midi, GERAET_MIDI)
            time.sleep(0.1)   # a fresh subscription needs a moment before the device takes messages
        return z

    def senden(self, daten):
        self.seq.send(self.aus, daten)
        time.sleep(0.002)

    def lesen(self):
        """[('daw' | 'midi', bytes)]"""
        return [("daw" if p == self.ein_daw else "midi", bytes(d)) for p, d in self.seq.receive()]

    def schliessen(self):
        self.seq.close()


def lauf(stop, log, geraet=None, vorn=hole_vorn, lernen=lc3.hole_lernen, post=schreibe, melde=lc3.melde_stellungen, geteilt=GETEILT,
         uhr=time.monotonic, tick=0.03, throws=None):
    """Runs until `stop` is set. DAW mode while a pattern machine is in front, standalone otherwise; standalone and dark pads at the end."""
    geraet = geraet or AlsaGeraet()
    hand = Hand(post, log, geteilt, throws or throw_keys.ThrowKeys("launchkey", log))
    hand.throws.start(stop)
    daw, gesendet, werte_ist, bewegt, namen_typ = False, {}, {}, {}, None
    texte_ist = {}   # encoder CC -> the value text the display holds; empty whenever the names were sent anew (the configuration resets the fields)
    da_um, vorn_um, lernen_um = 0.0, 0.0, 0.0
    da = False
    try:
        while not stop.is_set():
            jetzt = uhr()
            if jetzt >= da_um:
                da_um = jetzt + 1.0
                z = geraet.da()
                if z is None:
                    if da:
                        log("Launchkey: device gone")
                    da, daw, gesendet = False, False, {}
                    hand.throws.drop()   # pulled: no release will come
                elif z == "new" or not da:
                    da, daw, gesendet = True, False, {}
                    hand.throws.drop()
                    geraet.senden(daw_modus(False))   # a start from a crashed run may have left DAW mode on
                    log("Launchkey: device there")
            if jetzt >= vorn_um:
                vorn_um = jetzt + 0.25
                try:
                    hand.setze_vorn(vorn())
                except (OSError, ValueError):
                    pass   # page server away: keep what the unit shows
            if not da:
                stop.wait(tick)
                continue
            soll_daw = daw_gewollt(hand.v)
            if soll_daw and not daw:
                geraet.senden(daw_modus(True))
                for n in daw_einrichten() + namen_nachrichten(namen_schluessel(hand.v)):
                    geraet.senden(n)
                daw, gesendet, werte_ist, namen_typ, texte_ist = True, {}, {}, tuple(namen_von(hand.v)), {}
                log("Launchkey: DAW mode on, the pads are the pattern slots")
            elif daw and not soll_daw:
                for n in pad_nachrichten(pad_farben(None, 0), gesendet):
                    geraet.senden(n)
                geraet.senden(daw_modus(False))
                daw, gesendet, texte_ist = False, {}, {}
                hand.throws.drop()   # the DAW port is silent from now on, so is the release
                log("Launchkey: standalone again")
            if daw and soll_daw and tuple(namen_von(hand.v)) != namen_typ:   # the other unit: the knobs of its preset have other names
                namen_typ, texte_ist = tuple(namen_von(hand.v)), {}
                for n in namen_nachrichten(namen_schluessel(hand.v)):
                    geraet.senden(n)
            for quelle, daten in geraet.lesen():
                if quelle == "daw":
                    e = encoder_wert(daten)
                    if e is not None:
                        werte_ist[e[0]], bewegt[e[0]] = e[1], uhr()
                    else:
                        hand.daw(daten)
                else:
                    hand.midi(daten, daw)
            if daw:
                neu = pad_farben(hand.v, hand.slot())
                for n in pad_nachrichten(neu, gesendet):
                    geraet.senden(n)
                gesendet = neu
                if jetzt >= lernen_um:   # knob values back to the device, as the LC3 does: only for a place on the DAW port
                    schnell = any(jetzt - t < SCHNELL_BIS_S for t in bewegt.values())   # turned lately: the value text follows as soon as the project holds the value
                    lernen_um = jetzt + (SCHNELL_S if schnell else 1.0)
                    try:
                        l = lernen()
                        platz = platz_von(l)
                        if platz is not None:
                            neu_gesendet = {}
                            for cc, n in wert_nachrichten(werte(l, platz), werte_ist, bewegt, jetzt):
                                geraet.senden(n)
                                werte_ist[cc] = neu_gesendet[cc] = n[2]
                            if neu_gesendet:
                                melde(stellungen(l, platz, neu_gesendet))
                            texte = wert_texte(l, platz)
                            for n in text_nachrichten(texte, texte_ist, namen_von(hand.v)):
                                geraet.senden(n)
                            texte_ist = texte
                    except (OSError, ValueError) as e:
                        log("Launchkey: knob values not sent:", e)
            stop.wait(tick)
    finally:
        hand.throws.drop()
        hand.throws.work()
        if da:
            if daw:
                for n in pad_nachrichten(pad_farben(None, 0), gesendet):
                    geraet.senden(n)
                geraet.senden(daw_modus(False))
        geraet.schliessen()


if __name__ == "__main__":
    import sys
    import threading
    ende = threading.Event()
    try:
        lauf(ende, lambda *a: print(time.strftime("%H:%M:%S"), *a, file=sys.stderr, flush=True))
    except KeyboardInterrupt:
        ende.set()
