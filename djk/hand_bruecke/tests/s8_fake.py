# s8_fake.py: the S8 without the device, for the bridge tests: input reports built from s8_karte, the recording taken on the real
# device on 2026-11-14, and a bridge with no ALSA, no USB and no page server (MIDI goes into a list, page calls are recorded).
import copy
import io
import json
import sys
import urllib.error
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pult_bridge as pult_bruecke  # noqa: E402
import konsole  # noqa: E402
import s8_map as K  # noqa: E402
import s8_deckkeys  # noqa: E402
import s8_desk  # noqa: E402
import s8_fx  # noqa: E402
import s8_library  # noqa: E402
import s8_places  # noqa: E402
import s8_takeover as s8_uebernahme  # noqa: E402
import s8_loopdeck  # noqa: E402
import s8_view as s8_sicht  # noqa: E402

AUFNAHME = Path(__file__).resolve().parent / "captures" / "s8-guide.jsonl"  # input reports 0x01 of the device, 2026-11-14
PULT_JSON = Path(__file__).resolve().parents[2] / "config" / "controller" / "pult.json"


def bericht_tasten(*namen, strip=None, nibble=None):
    """Report 0x01 with the buttons `namen` (like "left_pad_1") held; `strip` = {side: finger position}, `nibble` = {byte: value}."""
    r = bytearray(41)
    r[0] = 0x01
    for name, b, m, _, _ in K.tasten():
        if name in namen:
            r[b] |= m
    for seite, pos in (strip or {}).items():
        b = 28 if seite == "left" else 34
        r[b], r[b + 1] = pos & 0xFF, pos >> 8
    for b, v in (nibble or {}).items():
        r[b] = v
    return bytes(r)


def bericht_analog(werte=None, encoder=None):
    """Report 0x02: raw 12-bit values {analog name: 0..4095} and screen encoder counts {encoder name: 0..999}."""
    r = bytearray(109)
    r[0] = 0x02
    for name, b, _, _, _ in K.analog():
        v = (werte or {}).get(name, 0)
        r[b], r[b + 1] = v & 0xFF, v >> 8
    for name, b in K.encoder():
        v = (encoder or {}).get(name, 0)
        r[b], r[b + 1] = v & 0xFF, v >> 8
    return bytes(r)


def aufnahme():
    """The recorded reports in order."""
    with open(AUFNAHME, encoding="utf-8") as f:
        return [bytes.fromhex(json.loads(z)["r"]) for z in f if z.strip()]


def pult_rows():
    """{(typ, kanal, nr): row} of config/controller/pult.json."""
    with open(PULT_JSON, encoding="utf-8") as f:
        return {(e["nachricht"]["typ"], e["nachricht"]["kanal"], e["nachricht"]["nr"]): e for e in json.load(f)["eintraege"]}


class Aufrufe:
    """Stands in for the page request classes of the bridge: every method call is recorded as (name, args)."""

    def __init__(self, log):
        self.log = log
        self.overtaken_rows = []   # rows whose value went out over MIDI: bookkeeping of the position sender, no request

    def __getattr__(self, name):
        return lambda *a, **k: self.log.append((name, a))

    def overtaken(self, path):
        self.overtaken_rows.append(path)

    def stellung(self, rows, then=None):
        """A page server that takes the position at once."""
        self.log.append(("stellung", (rows,)))
        if then:
            then()

    def deck(self, seite):
        return None

    def beat_jetzt(self):
        return None


class Refusal:
    """What a fake route answers to make the page refuse: an HTTP error with this JSON body."""

    def __init__(self, code, **body):
        self.code, self.body = code, body


class Server:
    """A page server in memory: {path, or path with query: answer, function(path, body) or Refusal}. Records every call."""

    def __init__(self, routes=None):
        self.routes = dict(routes or {})
        self.calls = []

    def __call__(self, pfad, body=None, timeout=1.0):
        self.calls.append((pfad, copy.deepcopy(body)))
        route = self.routes.get(pfad, self.routes.get(pfad.split("?")[0], Refusal(404, fehler="nicht_gefunden")))
        if callable(route):
            route = route(pfad, body)
        if isinstance(route, Refusal):
            raise urllib.error.HTTPError(pfad, route.code, "refused", {}, io.BytesIO(json.dumps(route.body).encode()))
        return copy.deepcopy(route)

    def posts(self):
        return [(p, b) for p, b in self.calls if b is not None]

    def asked(self, path):
        return [p for p, b in self.calls if b is None and p.split("?")[0] == path]


class Geraet:
    """The bridge with fake reports. `.midi` = what went to the core, `.aufrufe` = what went to the page classes of the bridge,
    `.server` = the page server the library and the place pads talk to."""

    def __init__(self):
        b = self.b = pult_bruecke.Bruecke.__new__(pult_bruecke.Bruecke)
        self.midi, self.aufrufe = [], []
        self.told_at_claim = []   # the positions told with the first analog report of a claim, per call
        self.alt1 = self.alt2 = None
        self.enc_alt, self.enc_rest = {}, {}
        b.monitor = False
        b.gesendet, b.zeilen = {}, pult_bruecke.pult_zeilen()
        b.deck = Aufrufe(self.aufrufe)
        b.loopdeck = Aufrufe(self.aufrufe)
        b.loops = {1: s8_loopdeck.LoopSicht(0), 2: s8_loopdeck.LoopSicht(1)}
        b.loop_groesse = {d: 4 for d in range(1, konsole.PLAYERS + 1)}
        b.sicht = {1: s8_sicht.Side(1), 2: s8_sicht.Side(2)}
        b.rolls = {}
        b.stand = {"ansicht": {1: "deck", 2: "deck"}, "loop_groesse": b.loop_groesse, "sicht": b.sicht, "zoom": {1: 32, 2: 32}}
        b.tasten, b.analog, b.encoder = K.tasten(), K.analog(), K.encoder()
        b.uebernahme = s8_uebernahme.Uebernahme()
        b.analog_loops, b.analog_v7, b.abholung = set(), {}, {}
        b.strip_zeit, b.strip_griff, b.strip_sprung = {}, {}, {}
        b.keys = s8_deckkeys.DeskKeys()
        b.senden = self.midi.append
        self.server = Server()
        b.library = s8_library.Library(lambda *a: None, anfrage=self.server, start=lambda fn: fn())
        b.stand["library"] = b.library
        self.zeit, self.beat = 0.0, None   # the clock of the place pads: seconds, and the transport beat (None: it stands)
        b.places = s8_places.Places(lambda *a: None, anfrage=self.server, clock=lambda: (self.beat, 120.0, 4), now=lambda: self.zeit,
                                    thread=False)
        b.stand["places"] = b.places
        b.fills = {}
        self.fx_state = None   # what the core reports about the FX units: ({unit: fields}, {unit: channels})
        b.fx = s8_fx.Fx(lambda *a: None, anfrage=self.server, core=lambda: self.fx_state, clock=lambda: (self.beat, 120.0, 4),
                        now=lambda: self.zeit, thread=False, start=lambda fn: fn())
        b.stand["fx"] = b.fx
        b.stand["keys"] = b.keys
        b.desk = s8_desk.Desk(b.stand, lambda *a: None, told=b.ziele_neu, anfrage=self.server, now=lambda: self.zeit, thread=False)
        b.stand["desk"] = b.desk
        b.tempo_nibble, b.tempo_asked = None, (None, 0.0)

    def tasten(self, *namen, **k):
        self.alt1 = self.b.s8_tasten(bericht_tasten(*namen, **k), self.alt1)
        self.b.places.work()
        self.b.fx.work()
        self.b.desk.work()

    def later(self, seconds):
        """Time passes: what waits for it is sent."""
        self.zeit += seconds
        self.b.places.work()
        self.b.fx.work()
        self.b.desk.work()

    def druecke(self, *namen):
        """Press `namen` together, then let everything go (after a first empty report)."""
        if self.alt1 is None:
            self.tasten()
        self.tasten(*namen)
        self.tasten()

    def analog(self, werte=None, encoder=None):
        """One report 0x02. What the first one after a claim tells the core is kept apart (`told_at_claim`), so `aufrufe` holds what
        a control did."""
        first, before = self.alt2 is None, len(self.aufrufe)
        self.alt2 = self.b.s8_analog(bericht_analog(werte, encoder), self.alt2, self.enc_alt, self.enc_rest)
        self.b.desk.work()
        if first:
            self.told_at_claim += [c[1][0] for c in self.aufrufe[before:] if c[0] == "stellung"]
            self.aufrufe[before:] = [c for c in self.aufrufe[before:] if c[0] != "stellung"]
