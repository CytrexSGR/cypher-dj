# Tests of mk2.Mk2Pult with an injected transport and a stub box: no USB device, no page server, no hardware.
import json
import struct
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import mk2  # noqa: E402


class FakeUsb:
    """Yields the given reports, then keeps the loop open for `warte` seconds so the box thread can run."""

    def __init__(self, berichte, warte=0.2):
        self.eingang, self.warte, self.gesendet = list(berichte), warte, []

    def senden(self, data):
        self.gesendet.append(bytes(data))

    def berichte(self, stop):
        yield from self.eingang
        time.sleep(self.warte)


class StubBox:
    def __init__(self, taste_antwort=False, frames=()):
        self.pads, self.tasten, self.antwort = [], [], taste_antwort
        self.frames, self.ticks, self.desk = list(frames), 0, False

    def pad(self, ev):
        self.pads.append((ev.kind, ev.index, ev.value))

    def taste(self, ev):
        self.tasten.append((ev.name, ev.value))
        return self.antwort

    def tick(self, jetzt):
        self.ticks += 1

    def rahmen(self):
        return self.frames.pop(0) if self.frames else None

    def rahmen_gruppen(self, erzwingen=False):
        return None

    def knopf_leds(self):
        return {}

    def bild_sicht(self):
        return None

    def dreh(self, index, delta):
        self.gedreht = getattr(self, "gedreht", []) + [(index, delta)]
        return True


def pad_bericht(index, druck):
    r = bytearray(65)
    r[0] = 0x20
    for k in range(16):
        struct.pack_into("<H", r, 1 + 2 * k, (k << 12))
    struct.pack_into("<H", r, 1 + 2 * index, (index << 12) | druck)
    return bytes(r)


def tasten_bericht(byte, bit):
    r = bytearray(25)
    r[0] = 0x01
    r[byte] = 1 << bit
    return bytes(r)


def pult(monkeypatch, usb, box=None):   # box=None: Baukasten desk only (the production default builds a groovebox)
    monkeypatch.setattr(mk2, "_get", lambda p: (_ for _ in ()).throw(OSError("no page server in tests")))
    monkeypatch.setattr(mk2, "_post", lambda p, b: (_ for _ in ()).throw(OSError("no page server in tests")))
    return mk2.Mk2Pult({"name": "none"}, lambda *a: None, usb=usb, box=box)


def lauf(p):
    p.lauf(threading.Event())


def test_pad_event_reaches_the_box(monkeypatch):
    box = StubBox()
    p = pult(monkeypatch, FakeUsb([pad_bericht(12, 900)]), box)
    lauf(p)
    assert box.pads == [("pad_down", 12, 900)]


def test_button_goes_to_box_first_and_is_swallowed_when_handled(monkeypatch):
    box = StubBox(taste_antwort=True)
    p = pult(monkeypatch, FakeUsb([tasten_bericht(2, 1)]), box)  # byte 2 bit 1 = step
    gesehen = []
    p.ereignis = gesehen.append
    lauf(p)
    assert box.tasten == [("step", True)]
    assert gesehen == []


def test_button_not_handled_by_box_reaches_the_desk(monkeypatch):
    box = StubBox(taste_antwort=False)
    p = pult(monkeypatch, FakeUsb([tasten_bericht(4, 2)]), box)  # group_c
    gesehen = []
    p.ereignis = gesehen.append
    lauf(p)
    assert box.tasten == [("group_c", True)]
    assert [(e.name, e.value) for e in gesehen] == [("group_c", True)]


def test_box_frame_is_sent_once_and_owns_the_pads(monkeypatch):
    rahmen = bytes([0x80]) + bytes(range(48))
    usb = FakeUsb([], warte=0.2)
    p = pult(monkeypatch, usb, StubBox(frames=[rahmen]))
    lauf(p)
    assert usb.gesendet.count(rahmen) == 1
    assert p.box.ticks >= 1
    # with a box, leds() sends its own groups and top buttons but no 0x80 pad report of its own
    assert [r[0] for r in usb.gesendet if len(r) == 49 and r[0] == 0x80] == [0x80]  # only the box frame


def test_a_knob_goes_to_the_box_in_groove_mode_and_to_the_desk_on_control(monkeypatch):
    box = StubBox()
    p = pult(monkeypatch, FakeUsb([]), box)
    ev = mk2.N.Event("encoder", index=2, value=1)
    p.ereignis(ev)
    assert box.gedreht == [(2, 1)] and p.offen == {}          # groove mode: never a desk knob
    box.desk = True
    p.ereignis(ev)
    assert box.gedreht == [(2, 1)] and list(p.offen) == ["erz/2/bk/3"]


def test_without_box_leds_sends_three_reports_as_before(monkeypatch):
    usb = FakeUsb([])
    p = pult(monkeypatch, usb)
    assert p.box is None and p.t is None
    p.leds()
    assert [(r[0], len(r)) for r in usb.gesendet] == [(0x81, 57), (0x80, 49), (0x82, 32)]


def test_pads_without_a_box_are_dropped(monkeypatch):
    usb = FakeUsb([pad_bericht(3, 900)], warte=0.05)
    p = pult(monkeypatch, usb)
    lauf(p)  # no exception, no t.close() on a missing transport
    assert usb.gesendet[0][0] == 0x81


class FakeNetz:
    """Stands in for mk2_netz.Netz: records notes, serves one snapshot, notes which loops and close calls happened."""
    letzte = None

    def __init__(self, basis=None, log=None):
        FakeNetz.letzte = self
        self.noten, self.geschlossen, self.schleifen = [], False, []
        outer = self

        class Lage:
            def sicht(self):
                return {"stand": {"1": None, "2": {"typ": "takt16", "spuren": [{"spur_id": "a", "name": "K"}]}, "3": None, "4": None},
                        "fokus_spur_id": "a", "projekt": None}

            def schleife(self, stop):
                outer.schleifen.append("lage")

        class Uhr:
            def beat(self, jetzt):
                return None

            def strom(self, stop, *a):
                outer.schleifen.append("uhr")

        self.lage, self.uhr = Lage(), Uhr()

    def note(self, platz, spur, ton, vel):
        self.noten.append((platz, spur, ton, vel))

    def schliessen(self):
        self.geschlossen = True


def test_default_box_is_a_groovebox_that_plays_the_focused_place(monkeypatch):
    monkeypatch.setattr(mk2, "Netz", FakeNetz)
    monkeypatch.setattr(mk2, "_get", lambda p: (_ for _ in ()).throw(OSError("no page server in tests")))
    monkeypatch.setattr(mk2, "_post", lambda p, b: (_ for _ in ()).throw(OSError("no page server in tests")))
    usb = FakeUsb([pad_bericht(12, 900), pad_bericht(12, 0)], warte=0.2)
    p = mk2.Mk2Pult({"name": "none"}, lambda *a: None, usb=usb)
    assert isinstance(p.box, mk2.Box) and p.box.netz is FakeNetz.letzte
    lauf(p)
    n = FakeNetz.letzte
    assert [x[:3] for x in n.noten] == [(2, 1, 60), (2, 1, 60)] and n.noten[0][3] == 61 and n.noten[1][3] == 0
    assert sorted(n.schleifen) == ["lage", "uhr"]   # the read loops were started
    assert n.geschlossen                            # and the sender stopped with the loop
    assert [r[0] for r in usb.gesendet if r[0] == 0x80 and len(r) == 49]   # the box frame lit the pads


def test_explicit_no_box_builds_no_netz(monkeypatch):
    FakeNetz.letzte = None
    monkeypatch.setattr(mk2, "Netz", FakeNetz)
    p = pult(monkeypatch, FakeUsb([]), None)
    assert p.box is None and FakeNetz.letzte is None


class GrooveNetz:
    """Minimal netz for a real Box: one machine place with one filled slot, no clock."""

    def __init__(self):
        self.posts, self.noten = [], []
        zelle = {"id": "z", "name": "A", "farbe": "#00ff00", "laenge_beats": 4}
        e = {"typ": "takt16", "lauf": {"muster": None, "ab_beat": 0, "wartend": None},
             "spuren": [{"spur_id": "a", "name": "K", "lauf": None, "zellen": [zelle] + [None] * 15}]}
        self.s = {"stand": {"1": e}, "fokus_spur_id": "a", "projekt": None}
        self.lage = self.uhr = self

    def sicht(self):
        return self.s

    def beat(self, jetzt):
        return None

    def post(self, pfad, body):
        self.posts.append((pfad, body))
        return {}

    def note(self, *a):
        self.noten.append(a)


def echte_box(n):
    return mk2.Box(n, lambda *a: None, sender=lambda f: f())


def test_leds_in_groove_mode_send_the_box_groups_and_its_button_leds(monkeypatch):
    usb = FakeUsb([])
    box = echte_box(GrooveNetz())
    box.modus = "step"
    p = pult(monkeypatch, usb, box)
    p.leds()
    gruppen, knoepfe = usb.gesendet[0], usb.gesendet[-1]
    assert gruppen == box.rahmen_gruppen(erzwingen=True) and max(gruppen[1:4]) > 0     # slot 1 is filled: lit, not the desk colours
    assert knoepfe[0] == 0x82 and knoepfe[1 + 1] == 127                               # `step` is the second LED of the order


def test_group_reaches_the_desk_only_after_control_and_the_desk_frame_returns(monkeypatch):
    n = GrooveNetz()
    box = echte_box(n)
    usb = FakeUsb([tasten_bericht(4, 2), tasten_bericht(2, 0), tasten_bericht(4, 2)], warte=0.2)   # group_c, control, group_c
    p = pult(monkeypatch, usb, box)
    gesehen = []
    p.ereignis = gesehen.append
    lauf(p)
    assert box.slot == 3 and box.desk is True
    assert [(e.name, e.value) for e in gesehen if e.name.startswith("group_") and e.value] == [("group_c", True)]   # only the second press
    # the loop saw CONTROL change the button LEDs and sent the report again: the last 0x82 report lights `control`
    knoepfe = [r for r in usb.gesendet if r[0] == 0x82][-1]
    assert knoepfe[1] == 127


def test_box_loop_sends_a_changed_group_frame_once(monkeypatch):
    n = GrooveNetz()
    usb = FakeUsb([], warte=0.25)
    p = pult(monkeypatch, usb, echte_box(n))
    lauf(p)
    assert len([r for r in usb.gesendet if r[0] == 0x81]) == 1      # leds() at start; the loop sends nothing while it is unchanged


def display_bytes(usb, rid):
    return b"".join(r[9:] for r in usb.gesendet if r[0] == rid and len(r) == 265)


def test_zeichnen_in_groove_mode_sends_the_box_images_and_in_desk_mode_the_desk(monkeypatch):
    import mk2_image as mk2_bild
    usb = FakeUsb([])
    box = echte_box(GrooveNetz())
    p = pult(monkeypatch, usb, box)
    p.zeichnen()
    links, rechts = mk2_bild.bilder(box.bild_sicht())
    assert display_bytes(usb, 0xE0) == mk2._packe(links) and display_bytes(usb, 0xE1) == mk2._packe(rechts)
    box.desk = True
    usb.gesendet.clear()
    p.zeichnen()
    assert box.bild_sicht() is None
    assert display_bytes(usb, 0xE0) != mk2._packe(links)           # the Baukasten desk draws its own page ("(no graph)")


def test_without_box_zeichnen_draws_the_desk_as_before(monkeypatch):
    usb = FakeUsb([])
    p = pult(monkeypatch, usb)
    p.zeichnen()
    assert len([r for r in usb.gesendet if r[0] in (0xE0, 0xE1)]) == 16


def test_mk2_plaetze_paths_are_valid_targets():
    pult_json = json.loads((Path(__file__).resolve().parents[2] / "contract" / "pult.json").read_text())
    pfade = {c["pfad"] for c in pult_json["container"]}
    instrumente = {f"erz/{n}" for n in pult_json["alias_stroeme"] if n != 1}
    for kanal, _, _ in mk2.PLAETZE:
        assert kanal in pfade or kanal in instrumente or kanal == "fx/3", kanal
    assert [k for k, _, _ in mk2.PLAETZE if k.startswith("pad/")] == ["pad/1", "pad/2"]
    assert [kurz for k, kurz, _ in mk2.PLAETZE if k.startswith("pad/")] == ["C", "D"]
