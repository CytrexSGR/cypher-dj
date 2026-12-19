# Tests of launchkey (Launchkey Mini MK4 25 as the play controller of a RAWLINE): fake MIDI device, fake page, no hardware, no network.
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import shared as ge  # noqa: E402
import launchkey as lk  # noqa: E402


def vorn(typ="rawline", muster=None, wartend=None, belegt=(1, 3), platz=2, schritt_tasten=True, nr=1):
    b = [False] * 16
    for i in belegt:
        b[i - 1] = True
    return {"platz": platz, "nr": nr, "typ": typ, "klang": "rawline-stimme", "spielt": muster is not None, "muster": muster, "wartend": wartend,
            "belegt": b, "offen": False, "fill": False, "modell": typ if typ in ("rawline", "lowline") else None, "schritt_tasten": schritt_tasten}


class FalscheSeite:
    def __init__(self):
        self.posts = []

    def post(self, pfad, koerper):
        self.posts.append((pfad, koerper))
        return {"ok": True}


def hand(v):
    s = FalscheSeite()
    h = lk.Hand(s.post, lambda *a: None, ge.Geteilt())
    h.setze_vorn(v)
    return h, s


def pad(slot, vel=100):
    return bytes([0x90, lk.PADS[slot - 1], vel])


# -- the device messages --------------------------------------------------------------------------------------------------------------
def test_daw_messages_are_the_measured_ones():
    assert lk.daw_modus(True) == bytes([0x9F, 0x0C, 0x7F])
    assert lk.daw_modus(False) == bytes([0x9F, 0x0C, 0x00])
    assert lk.daw_einrichten() == [bytes([0x9F, 0x0B, 0x7F]), bytes([0xB6, 0x1D, 0x02]), bytes([0xB6, 0x1E, 0x02])]


def test_pad_map_is_the_guide_layout_top_row_first():
    assert lk.PADS[:8] == [96, 97, 98, 99, 100, 101, 102, 103]
    assert lk.PADS[8:] == [112, 113, 114, 115, 116, 117, 118, 119]
    assert lk.pad_rgb(96, (0, 127, 20)) == bytes([0xF0, 0x00, 0x20, 0x29, 0x02, 0x13, 0x01, 0x43, 96, 0, 127, 20, 0xF7])


def test_display_names_go_to_the_encoder_targets_in_knob_order():
    m = lk.namen_nachrichten()
    assert m[0] == bytes([0xF0, 0x00, 0x20, 0x29, 0x02, 0x13, 0x04, 0x15, 0x44, 0xF7])
    assert m[1] == bytes([0xF0, 0x00, 0x20, 0x29, 0x02, 0x13, 0x06, 0x15, 0x00]) + b"CUTOFF" + bytes([0xF7])
    assert [x[7] for x in m[::2]] == list(range(0x15, 0x1D))


def test_reading_daw_port():
    assert lk.lese_daw(pad(1)) == ("pad", 1)
    assert lk.lese_daw(pad(16)) == ("pad", 16)
    assert lk.lese_daw(pad(3, 0)) is None, "a release (velocity 0) is nothing"
    assert lk.lese_daw(bytes([0x80, 96, 0])) is None
    assert lk.lese_daw(bytes([0xB0, 115, 127])) == ("play",)
    assert lk.lese_daw(bytes([0xB0, 115, 0])) is None
    assert lk.lese_daw(bytes([0xB0, 117, 127])) == ("rec",)
    assert lk.lese_daw(bytes([0xB0, 117, 0])) is None
    assert lk.lese_daw(bytes([0xB1, 115, 127])) is None, "channel 1 only"
    assert lk.lese_daw(bytes([0xF8])) is None and lk.lese_daw(bytes([0xFA])) is None, "clock and start are ignored"


def test_reading_midi_in_ignores_clock_and_realtime_and_the_drum_pads():
    for rt in (0xF8, 0xFA, 0xFB, 0xFC):
        assert lk.lese_midi(bytes([rt])) is None
    assert lk.lese_midi(bytes([0x90, 60, 100])) == ("taste", 60)
    assert lk.lese_midi(bytes([0x90, 60, 0])) is None
    assert lk.lese_midi(bytes([0x99, 36, 100])) is None, "channel 10 = drum pads"
    assert lk.lese_midi(bytes([0xBF, 117, 127])) == ("rec",)
    assert lk.lese_midi(bytes([0xB0, 117, 127])) is None, "REC of standalone is on channel 16"


# -- pad colours ----------------------------------------------------------------------------------------------------------------------
def test_pad_colours_by_state():
    f = lk.pad_farben(vorn(muster=1, wartend=3, belegt=(1, 2, 3)), slot=2)
    assert f[lk.PADS[0]] == lk.SPIELT
    assert f[lk.PADS[1]] == lk.EDIT, "the slot being edited is white"
    assert f[lk.PADS[2]] == lk.WARTEND
    assert f[lk.PADS[3]] == lk.DUNKEL
    f = lk.pad_farben(vorn(belegt=(1, 5)), slot=9)
    assert f[lk.PADS[0]] == lk.BELEGT and f[lk.PADS[4]] == lk.BELEGT and f[lk.PADS[8]] == lk.EDIT
    assert len(f) == 16


def test_pads_go_dark_when_no_pattern_machine_is_in_front():
    assert set(lk.pad_farben(None, 1).values()) == {lk.SCHWARZ}
    assert set(lk.pad_farben(vorn(typ="loopdeck"), 1).values()) == {lk.SCHWARZ}
    for t in ("rawline", "lowline", "takt16", "rb338", "frei"):
        assert lk.daw_gewollt(vorn(t)), t   # every groove machine
    assert not lk.daw_gewollt(vorn("loopdeck")) and not lk.daw_gewollt(None)


def test_led_diff_sends_only_what_changed():
    a = lk.pad_farben(vorn(), 1)
    assert lk.pad_nachrichten(a, a) == []
    b = dict(a)
    b[lk.PADS[4]] = lk.SPIELT
    assert lk.pad_nachrichten(b, a) == [lk.pad_rgb(lk.PADS[4], lk.SPIELT)]
    assert len(lk.pad_nachrichten(a, {})) == 16


# -- presses ----------------------------------------------------------------------------------------------------------------------------
def test_pad_on_a_filled_slot_sets_the_edit_slot_and_launches_it():
    h, s = hand(vorn(belegt=(1, 3)))
    h.daw(pad(3))
    assert s.posts == [("/maschine/start", {"platz": 2, "muster": 3, "spur": 1})]
    assert h.slot() == 3


def test_pad_on_an_empty_slot_only_chooses_it_for_editing():
    h, s = hand(vorn(belegt=(1,)))
    h.daw(pad(5))
    assert s.posts == []
    assert h.slot() == 5


def test_play_toggles_start_of_the_edit_slot_and_stop():
    h, s = hand(vorn(belegt=(1, 3)))
    h.daw(bytes([0xB0, 115, 127]))
    assert s.posts == [("/maschine/start", {"platz": 2, "muster": 1, "spur": 1})], "no slot chosen: the first filled one"
    h.setze_vorn(vorn(muster=1, belegt=(1, 3)))
    h.daw(bytes([0xB0, 115, 127]))
    assert s.posts[-1] == ("/maschine/stopp", {"platz": 2, "spur": 1})
    h.daw(pad(3))
    h.setze_vorn(vorn(muster=None, belegt=(1, 3)))
    h.daw(bytes([0xB0, 115, 127]))
    assert s.posts[-1] == ("/maschine/start", {"platz": 2, "muster": 3, "spur": 1}), "the edit slot is what starts"


def test_play_edit_slot_defaults_to_the_playing_pattern():
    h, s = hand(vorn(muster=3, belegt=(1, 3)))
    assert h.slot() == 3


def test_rec_acts_on_the_daw_port_and_on_midi_in_only_when_standalone():
    h, s = hand(vorn())
    h.daw(bytes([0xB0, 117, 127]))
    assert s.posts == [("/maschine/aufnahme_taste", {"aktion": "rec"})]
    h.midi(bytes([0xBF, 117, 127]), daw_an=True)
    assert len(s.posts) == 1, "in DAW mode REC from MIDI In would be a second press"
    h.midi(bytes([0xBF, 117, 127]), daw_an=False)
    assert len(s.posts) == 2


def test_rec_in_standalone_with_a_drum_machine_in_front_still_presses_the_recorder_key():
    h, s = hand(vorn(typ="loopdeck"))
    h.midi(bytes([0xBF, 117, 127]), daw_an=False)
    assert s.posts == [("/maschine/aufnahme_taste", {"aktion": "rec"})]
    h.daw(pad(1))
    assert len(s.posts) == 1, "pads are no slots on a drum machine"


def test_key_sets_the_note_of_the_selected_step_only():
    h, s = hand(vorn(belegt=(1, 3)))
    h.midi(bytes([0x90, 50, 100]), daw_an=True)
    assert s.posts == [], "no step selected: the key only sounds"
    h.geteilt.waehle_slot(3)
    h.geteilt.waehle_schritt(5)
    h.midi(bytes([0x90, 50, 100]), daw_an=True)
    assert s.posts == [("/maschine/schritt_aendern", {"platz": 2, "slot": 3, "schritt": 5, "art": "ton", "ton": 50, "spur": 1})]
    h.midi(bytes([0x90, 50, 0]), daw_an=True)
    h.midi(bytes([0xF8]), daw_an=True)
    assert len(s.posts) == 1


def test_key_sets_the_note_of_the_selected_step_on_a_lowline_too():
    h, s = hand(vorn(typ="lowline", belegt=(1, 3)))
    h.midi(bytes([0x90, 41, 100]), daw_an=True)
    assert s.posts == [], "no step selected: the key only sounds"
    h.geteilt.waehle_slot(3)
    h.geteilt.waehle_schritt(7)
    h.midi(bytes([0x90, 41, 100]), daw_an=True)
    assert s.posts == [("/maschine/schritt_aendern", {"platz": 2, "slot": 3, "schritt": 7, "art": "ton", "ton": 41, "spur": 1})]


def test_display_names_follow_the_machine_type():
    r, l = lk.namen_nachrichten("rawline"), lk.namen_nachrichten("lowline")
    assert r == lk.namen_nachrichten() and len(r) == len(l) == 16
    assert l[1] == bytes([0xF0, 0x00, 0x20, 0x29, 0x02, 0x13, 0x06, 0x15, 0x00]) + b"CUTOFF" + bytes([0xF7])
    assert l[9] == bytes([0xF0, 0x00, 0x20, 0x29, 0x02, 0x13, 0x06, 0x19, 0x00]) + b"DRIVE" + bytes([0xF7])
    assert r[9] != l[9]


def test_key_entry_stops_when_another_machine_comes_to_the_front():
    h, s = hand(vorn())
    h.geteilt.waehle_schritt(2)
    h.setze_vorn(vorn(platz=3))
    h.midi(bytes([0x90, 50, 100]), daw_an=True)
    assert s.posts == [], "the selection belonged to the other place"


def test_a_refused_post_is_logged_not_raised():
    log = []
    h = lk.Hand(lambda p, k: (_ for _ in ()).throw(OSError("409")), lambda *a: log.append(a), ge.Geteilt())
    h.setze_vorn(vorn())
    h.daw(bytes([0xB0, 117, 127]))
    assert log and "refused" in " ".join(map(str, log[0]))


# -- knob values back -------------------------------------------------------------------------------------------------------------------
def lernen(platz=4, port="Midi-Bridge:Launchkey Mini MK4 25: DAW In (capture)"):
    return {"controller": [{"platz": platz, "port": port}],
            "zuordnungen": [{"platz": platz, "kanal": 0, "nr": 21 + i, "typ": "cc", "art": "absolut", "pfad": f"erz/1/bk/{9 + i}", "wert": i / 7} for i in range(8)]}


def test_place_on_the_daw_port_is_found():
    assert lk.platz_von(lernen()) == 4
    assert lk.platz_von(lernen(port="Midi-Bridge:Launchkey Mini MK4 25: MIDI In (capture)")) is None
    assert lk.platz_von(lernen(port="Midi-Bridge:LC3 1: DAW In (capture)")) is None


def test_values_go_back_on_channel_16_after_the_encoder_rested():
    w = lk.werte(lernen(), 4)
    assert w[21] == 0 and w[28] == 127
    m = lk.wert_nachrichten(w, {}, {}, 100.0)
    assert m[0] == (21, bytes([0xBF, 21, 0])) and len(m) == 8
    assert lk.wert_nachrichten(w, {c: v for c, v in w.items()}, {}, 100.0) == []
    assert lk.wert_nachrichten(w, {}, {22: 99.5}, 100.0)[0][0] == 21 and len(lk.wert_nachrichten(w, {}, {22: 99.5}, 100.0)) == 7, "22 moved half a second ago"
    assert lk.stellungen(lernen(), 4, {28: 127}) == [{"pfad": "erz/1/bk/16", "wert": 1.0}]


# -- the loop with a fake device ---------------------------------------------------------------------------------------------------------
class FalschesGeraet:
    def __init__(self):
        self.gesendet, self.eingang, self.zustand, self.zu = [], [], "new", False

    def da(self):
        z, self.zustand = self.zustand, "kept"
        return z

    def senden(self, d):
        self.gesendet.append(d)

    def lesen(self):
        e, self.eingang = self.eingang, []
        return e

    def schliessen(self):
        self.zu = True


def laufe(v, geraet, seite=None, lernen_antwort=None, runden=6):
    stop = threading.Event()
    s = seite or FalscheSeite()
    zaehler = {"n": 0}
    stand = {"v": v}

    def uhr():
        zaehler["n"] += 1
        return zaehler["n"] * 0.3

    def hole():
        return stand["v"]

    orig_wait = stop.wait

    def wait(_t):
        stand["runde"] = stand.get("runde", 0) + 1
        if stand["runde"] >= runden:
            stop.set()
        return orig_wait(0)

    stop.wait = wait
    th = threading.Thread(target=lk.lauf, args=(stop, lambda *a: None), kwargs=dict(
        geraet=geraet, vorn=hole, lernen=lambda: lernen_antwort or {}, post=s.post, melde=lambda x: s.posts.append(("stellung", x)),
        geteilt=ge.Geteilt(), uhr=uhr, tick=0))
    th.start()
    th.join(5)
    assert not th.is_alive()
    return s


def test_loop_rawline_in_front_puts_the_unit_in_daw_mode_and_lights_the_pads_then_leaves_it():
    g = FalschesGeraet()
    laufe(vorn(muster=1, belegt=(1, 3)), g)
    assert g.gesendet[0] == lk.daw_modus(False), "the first thing after connecting: clear a leftover DAW mode"
    assert lk.daw_modus(True) in g.gesendet
    i = g.gesendet.index(lk.daw_modus(True))
    assert g.gesendet[i + 1:i + 4] == lk.daw_einrichten()
    assert lk.pad_rgb(lk.PADS[0], lk.SPIELT) in g.gesendet
    assert lk.pad_rgb(lk.PADS[2], lk.BELEGT) in g.gesendet
    assert g.gesendet[-1] == lk.daw_modus(False), "standalone again at the end"
    assert lk.pad_rgb(lk.PADS[0], lk.SCHWARZ) in g.gesendet, "pads dark at the end"
    assert g.zu


def test_loop_drum_machine_in_front_stays_standalone_and_sends_no_pad_colour():
    g = FalschesGeraet()
    laufe(vorn(typ="loopdeck"), g)
    assert lk.daw_modus(True) not in g.gesendet
    assert not any(len(m) > 8 and m[6:8] == bytes([0x01, 0x43]) for m in g.gesendet), "no pad RGB message while standalone"


def test_loop_pad_press_from_the_daw_port_reaches_the_page():
    g = FalschesGeraet()
    g.eingang = [("daw", pad(3))]
    s = laufe(vorn(belegt=(1, 3)), g)
    assert ("/maschine/start", {"platz": 2, "muster": 3, "spur": 1}) in s.posts


def test_loop_back_to_standalone_when_the_machine_goes():
    g = FalschesGeraet()
    stop = threading.Event()
    stand = {"v": vorn()}
    n = {"i": 0}

    def wait(_t):
        n["i"] += 1
        if n["i"] == 3:
            stand["v"] = vorn(typ="loopdeck")
        if n["i"] >= 7:
            stop.set()
        return False

    stop.wait = wait
    t = [0.0]

    def uhr():
        t[0] += 0.3
        return t[0]

    lk.lauf(stop, lambda *a: None, geraet=g, vorn=lambda: stand["v"], lernen=lambda: {}, post=lambda p, k: None, melde=lambda x: None, geteilt=ge.Geteilt(), uhr=uhr, tick=0)
    assert g.gesendet.count(lk.daw_modus(True)) == 1
    assert g.gesendet.count(lk.daw_modus(False)) >= 2
    assert g.gesendet.index(lk.daw_modus(False), g.gesendet.index(lk.daw_modus(True))) > g.gesendet.index(lk.daw_modus(True))


def test_key_to_step_needs_the_step_keys_switch():
    h, s = hand(vorn(belegt=(1, 3), schritt_tasten=False))
    h.geteilt.waehle_slot(3)
    h.geteilt.waehle_schritt(5)
    h.midi(bytes([0x90, 50, 100]), daw_an=True)
    assert s.posts == [], "STEP KEYS off: the key only plays"
    h.setze_vorn(vorn(belegt=(1, 3), schritt_tasten=True))
    h.midi(bytes([0x90, 50, 100]), daw_an=True)
    assert len(s.posts) == 1


def test_key_to_step_is_decided_by_the_unit_model_not_by_a_type_list():
    for typ, modell in (("takt16", "takt"), ("rb338", "rb"), ("frei", "rb"), ("frei", "takt")):
        v = dict(vorn(typ=typ, nr=3), modell=modell)
        h, s = hand(v)
        h.geteilt.waehle_slot(2)
        h.geteilt.waehle_schritt(4)
        h.midi(bytes([0x90, 55, 100]), daw_an=True)
        assert s.posts == [("/maschine/schritt_aendern", {"platz": 2, "slot": 2, "schritt": 4, "art": "ton", "ton": 55, "spur": 3})], (typ, modell)
    v = dict(vorn(typ="frei", nr=2), modell=None)   # a unit without a step model: the key only plays
    h, s = hand(v)
    h.geteilt.waehle_schritt(4)
    h.midi(bytes([0x90, 55, 100]), daw_an=True)
    assert s.posts == []


def test_selection_belongs_to_the_unit():
    h, s = hand(dict(vorn(typ="takt16", nr=1), modell="takt"))
    h.geteilt.waehle_schritt(4)
    h.setze_vorn(dict(vorn(typ="takt16", nr=2), modell="takt"))
    h.midi(bytes([0x90, 55, 100]), daw_an=True)
    assert s.posts == [], "another unit: the step selected on the first one is forgotten"


def test_knob_names_follow_the_preset_of_the_sound_graph():
    assert lk.namen_von({"typ": "takt16", "klang": "takt-stimme"}) == ["CUTOFF", "RESO", "ENV DEPTH", "FILTER DECAY", "AMP DECAY", "TUNE", "OVERDRIVE", "VOLUME"]
    assert lk.namen_von({"typ": "takt16", "klang": "tk-abc123"}) == lk.namen_von({"typ": "takt16", "klang": "takt-stimme"})
    assert lk.namen_von({"typ": "frei", "klang": None}) == [], "an RB-338 unit has no learnable knobs: no names"
    assert len(lk.namen_nachrichten("takt-stimme")) == 16


# -- the unit in front, not the machine ---------------------------------------------------------------------------------------------------
def test_pads_play_and_stop_act_on_the_unit_in_front_only():
    h, s = hand(vorn(typ="rb338", belegt=(1, 3), nr=2))
    h.daw(pad(3))
    assert s.posts[-1] == ("/maschine/start", {"platz": 2, "muster": 3, "spur": 2})
    h.daw(bytes([0xB0, 115, 127]))
    assert s.posts[-1] == ("/maschine/start", {"platz": 2, "muster": 3, "spur": 2})
    h.setze_vorn(vorn(typ="rb338", muster=3, belegt=(1, 3), nr=2))
    h.daw(bytes([0xB0, 115, 127]))
    assert s.posts[-1] == ("/maschine/stopp", {"platz": 2, "spur": 2})
    assert all("spur" in k for _p, k in s.posts)


def test_play_cancels_a_pending_launch_instead_of_restarting():
    h, s = hand(vorn(muster=None, wartend=3, belegt=(1, 3)))
    h.daw(bytes([0xB0, 115, 127]))
    assert s.posts == [("/maschine/stopp", {"platz": 2, "spur": 1})]


def test_play_on_an_empty_edit_slot_does_nothing_when_stopped():
    h, s = hand(vorn(belegt=(1,)))
    h.geteilt.waehle_slot(5)
    h.daw(bytes([0xB0, 115, 127]))
    assert s.posts == []
    h.setze_vorn(vorn(muster=1, belegt=(1,)))
    h.daw(bytes([0xB0, 115, 127]))
    assert s.posts == [("/maschine/stopp", {"platz": 2, "spur": 1})], "a running unit still stops"


# -- display names ------------------------------------------------------------------------------------------------------------------------
def test_names_are_sent_on_daw_entry():
    """Regression: namen_nachrichten(namen_von(v)) passed a list as the key and sent nothing."""
    for klang, erst in (("rawline-stimme", b"CUTOFF"), ("lowline-stimme", b"CUTOFF"), ("takt-stimme", b"CUTOFF"), ("tk-abc123", b"CUTOFF")):
        g = FalschesGeraet()
        laufe(dict(vorn(), klang=klang), g)
        texte = [m for m in g.gesendet if m[6:7] == b"\x06"]
        assert len(texte) == 8, klang
        assert texte[0].endswith(erst + bytes([0xF7])), klang


def test_names_of_a_unit_without_knobs_are_blank_so_old_labels_do_not_stay():
    g = FalschesGeraet()
    laufe(dict(vorn(typ="rb338"), klang=None), g)
    texte = [m for m in g.gesendet if m[6:7] == b"\x06"]
    assert len(texte) == 8 and all(m[9:-1] == b"" for m in texte)


def test_names_change_when_the_other_unit_comes_to_the_front():
    g = FalschesGeraet()
    stand = {"v": dict(vorn(), klang="rawline-stimme")}
    n = {"i": 0}
    stop = threading.Event()

    def wait(_t):
        n["i"] += 1
        if n["i"] == 3:
            stand["v"] = dict(vorn(typ="rb338", nr=2), klang=None)
        if n["i"] >= 8:
            stop.set()
        return False

    stop.wait = wait
    t = [0.0]

    def uhr():
        t[0] += 0.3
        return t[0]

    lk.lauf(stop, lambda *a: None, geraet=g, vorn=lambda: stand["v"], lernen=lambda: {}, post=lambda p, k: None, melde=lambda x: None, geteilt=ge.Geteilt(), uhr=uhr, tick=0)
    texte = [m for m in g.gesendet if m[6:7] == b"\x06"]
    assert len(texte) == 16 and texte[0].endswith(b"CUTOFF" + bytes([0xF7])) and texte[8][9:-1] == b""


def test_a_refused_key_write_forgets_the_selected_step():
    h = lk.Hand(lambda p, k: (_ for _ in ()).throw(OSError("409")), lambda *a: None, ge.Geteilt())
    h.setze_vorn(vorn(belegt=(1, 3)))
    h.geteilt.waehle_slot(3)
    h.geteilt.waehle_schritt(5)
    h.midi(bytes([0x90, 50, 100]), daw_an=True)
    assert h.geteilt.schritt() is None


# -- the value as text on the display (ADR 048) ------------------------------------------------------------------------------------------
def mit_text(texte, platz=4):
    l = lernen(platz)
    for z in l["zuordnungen"]:
        if z["nr"] in texte:
            z["text"] = texte[z["nr"]]
    return l


def test_value_texts_come_from_the_assignments_of_the_place_that_carry_one():
    l = mit_text({21: "4.3 kHz", 22: "450 ms", 23: "  ", 24: 7})
    assert lk.wert_texte(l, 4) == {21: "4.3 kHz", 22: "450 ms"}, "blank and non-string texts are no text"
    assert lk.wert_texte(l, 3) == {}
    assert lk.wert_texte(lernen(), 4) == {}


def test_an_encoder_with_a_text_is_name_plus_text_and_one_that_lost_it_is_the_number_again():
    namen = lk.NAMEN
    an = lk.text_nachrichten({21: "4.3 kHz"}, {}, namen)
    assert an == [lk.anzeige_konfig(21, 0x41), lk.anzeige_text(21, 0, "CUTOFF"), lk.anzeige_text(21, 1, "4.3 kHz")]
    assert an[0] == lk.KOPF + bytes([0x04, 21, 0x41, 0xF7]) and an[2] == lk.KOPF + bytes([0x06, 21, 1]) + b"4.3 kHz" + bytes([0xF7])
    assert lk.text_nachrichten({21: "4.4 kHz"}, {21: "4.3 kHz"}, namen) == [lk.anzeige_text(21, 1, "4.4 kHz")], "only the text moved: the value field alone"
    assert lk.text_nachrichten({21: "4.3 kHz"}, {21: "4.3 kHz"}, namen) == []
    assert lk.text_nachrichten({}, {21: "4.3 kHz"}, namen) == [lk.anzeige_konfig(21, 0x44), lk.anzeige_text(21, 0, "CUTOFF")]
    assert lk.text_nachrichten({28: "50 %"}, {}, [])[1] == lk.anzeige_text(28, 0, ""), "a unit without a name list: blank name, the text still shows"


def test_loop_sends_the_value_text_once_and_only_the_field_when_it_changes():
    g = FalschesGeraet()
    antwort = mit_text({21: "4.3 kHz"})
    laufe(vorn(), g, lernen_antwort=antwort, runden=4)
    assert g.gesendet.count(lk.anzeige_text(21, 1, "4.3 kHz")) == 1
    assert lk.anzeige_konfig(21, 0x41) in g.gesendet
    assert g.gesendet.index(lk.anzeige_konfig(21, 0x41)) > g.gesendet.index(lk.anzeige_konfig(21, 0x44)), "the names (arrangement 4) first, then the text arrangement"
    # the encoders without text keep arrangement 4 and send no value field
    assert not [m for m in g.gesendet if m[6:9] == bytes([0x06, 22, 1])]


# -- display names from the panel (ADR 047): the `short` labels of the panel description, the hard-coded lists only as a fallback --------------------------------
def test_display_names_are_the_short_labels_of_the_panel_in_preset_order():
    assert lk.namen_liste("rawline-stimme") == ["CUTOFF", "RESO", "ENV MOD", "DECAY", "ACCENT", "GATE", "SLIDE TIME", "VOLUME"]
    assert lk.namen_liste("lowline-stimme") == ["CUTOFF", "RESO", "ENV AMOUNT", "FILTER DECAY", "DRIVE", "AMP DECAY", "SUB", "VOLUME"]
    assert lk.namen_liste("rawline") == lk.namen_liste("rawline-stimme") and lk.namen_liste("lowline") == lk.namen_liste("lowline-stimme")


def test_display_names_fit_the_device_text_field():
    for graph in ("rawline-stimme", "lowline-stimme", "takt-stimme"):
        assert len(lk.namen_liste(graph)) == 8 and all(1 <= len(n) <= 12 for n in lk.namen_liste(graph)), graph


def test_without_panel_fields_the_hard_coded_names_stay(tmp_path, monkeypatch):
    """A graph whose panel has no `short` (or no panel at all) keeps the lists of before."""
    import json
    (tmp_path / "paneele").mkdir()
    (tmp_path / "werk").mkdir()
    pan = {"sections": [{"id": "s", "controls": [{"id": f"c{i}", "type": "knob", "label": f"L{i}", "bind": {"param": f"k{i}"}} for i in range(1, 9)]}]}
    (tmp_path / "paneele" / "rawline-stimme.json").write_text(json.dumps(pan))
    (tmp_path / "werk" / "rawline-stimme.json").write_text(json.dumps({"eintraege": [{"regler": f"Knob {i}", "knopf": i} for i in range(1, 9)]}))
    monkeypatch.setattr(lk, "PANEELE", tmp_path / "paneele")
    monkeypatch.setattr(lk, "WERK_LK", tmp_path / "werk")
    assert lk.namen_liste("rawline-stimme") == lk.NAMEN
    monkeypatch.setattr(lk, "PANEELE", tmp_path / "nowhere")
    assert lk.namen_liste("lowline-stimme") == lk.NAMEN_LOWLINE and lk.namen_liste("tk-abc") == lk.NAMEN_TAKT
    assert lk.namen_liste("synth-mono") == []


def test_a_graph_with_a_generated_preset_and_shorts_gets_names_without_any_list(tmp_path, monkeypatch):
    import json
    (tmp_path / "paneele").mkdir()
    (tmp_path / "werk").mkdir()
    pan = {"sections": [{"id": "s", "controls": [{"id": "a", "type": "knob", "label": "A", "bind": {"param": "k4"}, "short": "ALPHA"},
                                                 {"id": "b", "type": "knob", "label": "B", "bind": {"param": "k2"}, "short": "BETA"}]}]}
    (tmp_path / "paneele" / "plug.json").write_text(json.dumps(pan))
    (tmp_path / "werk" / "plug.json").write_text(json.dumps({"eintraege": [{"regler": "Knob 1", "knopf": 2}, {"regler": "Knob 2", "knopf": 4}]}))
    monkeypatch.setattr(lk, "PANEELE", tmp_path / "paneele")
    monkeypatch.setattr(lk, "WERK_LK", tmp_path / "werk")
    assert lk.namen_liste("plug") == ["BETA", "ALPHA"]


def test_a_json_only_panel_gets_its_display_names_from_the_box_schemas(tmp_path, monkeypatch):
    """fx-echo carries no `short` itself: its names come from the schemas its sections name (generic resolver, ADR 047)."""
    import json
    sys.path.insert(0, str(lk.DJK / "ui" / "areas" / "controller" / "werk"))
    sys.path.insert(0, str(lk.DJK / "instruments" / "modular_dsp"))
    import build_pages as bs
    assert "short" not in (lk.PANEELE / "fx-echo.json").read_text()
    (tmp_path / "werk").mkdir()
    (tmp_path / "werk" / "fx-echo.json").write_text(bs.launchkey_text("fx-echo"))
    monkeypatch.setattr(lk, "WERK_LK", tmp_path / "werk")
    namen = lk.namen_liste("fx-echo")
    assert namen == ["FEEDBACK", "MIX", "HIGH CUT", "DUCK"], namen
    assert len(lk.namen_nachrichten("fx-echo")) == 8, "four names, each a config and a text message"
