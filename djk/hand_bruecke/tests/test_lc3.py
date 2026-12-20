# Tests of lc3 (Launch Control 3 feedback): which place is the device, what each encoder shows, which bytes go out.
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import lc3  # noqa: E402

LERNEN = {
    "controller": [{"platz": 1, "port": "Midi-Bridge:LPD8: MIDI 1 (capture)", "name": "LPD8"},
                   {"platz": 2, "port": "Midi-Bridge:LC3 1: DAW In (capture)", "name": "LC3 1"}],
    "zuordnungen": [{"pfad": "fx/3/bk/4", "kanal": 16, "nr": 13, "platz": 2, "name": "fx/3 Cutoff"},
                    {"pfad": "deck/1/filter", "kanal": 16, "nr": 14, "platz": 2, "name": "deck/1/filter"},
                    {"pfad": "deck/2/filter", "kanal": 16, "nr": 14, "platz": 1, "name": "deck/2/filter"},   # another device, same CC
                    {"pfad": "xfader", "kanal": 1, "nr": 15, "platz": 2, "name": "xfader"}],                  # not a DAW mode encoder
}


def test_place_only_with_the_daw_port():
    assert lc3.platz_von(LERNEN) == 2
    plain = {"controller": [{"platz": 2, "port": "Midi-Bridge:LC3 1: MIDI In (capture)"}]}
    assert lc3.platz_von(plain) is None, "the plain MIDI port leaves the device alone"
    assert lc3.platz_von({}) is None


def test_soll_colours_by_group_and_names():
    s = lc3.soll(LERNEN, 2)
    assert set(s) == set(range(13, 29)) | set(range(37, 45))
    assert s[13] == (21, "fx/3 Cutoff")
    assert s[14] == (41, "deck/1/filter")
    assert s[15] == (0, "free"), "a CC on another channel is not an encoder of DAW mode"
    assert s[28] == (0, "free")


def test_messages_bytes_and_diff():
    s = lc3.soll(LERNEN, 2)
    alle = lc3.nachrichten(s, {})
    assert alle[0] == bytes([0xB0, 13, 21])
    assert alle[1] == bytes([0xF0, 0x00, 0x20, 0x29, 0x02, 0x16, 0x04, 13, 0x44, 0xF7])
    assert alle[2] == bytes([0xF0, 0x00, 0x20, 0x29, 0x02, 0x16, 0x06, 13, 0x00]) + b"fx/3 Cutoff" + bytes([0xF7])
    assert len(alle) == 16 * 3 + 8, "16 encoders (LED, config, text) and 8 button LEDs"
    assert lc3.nachrichten(s, s) == []
    neu = dict(s)
    neu[13] = (21, "fx/3 Resonance")   # same colour, new name: no LED message
    assert [n[0] for n in lc3.nachrichten(neu, s)] == [0xF0, 0xF0]
    assert lc3.daw_modus(True) == bytes([0x9F, 0x0C, 0x7F]) and lc3.daw_modus(False) == bytes([0x9F, 0x0C, 0x00])


def test_text_is_ascii_and_cut():
    t = lc3.anzeige_text(13, 0, "Dämpfung sehr lang und noch länger")
    assert t[-1] == 0xF7 and len(t) == 9 + lc3.TEXT_MAX + 1
    assert all(0x20 <= b <= 0x7E for b in t[9:-1])


def test_soll_skips_learned_buttons_and_pads():
    lernen = {"zuordnungen": [{"pfad": "fx/3/bk/4", "kanal": 16, "nr": 13, "platz": 2, "name": "fx/3 Cutoff"},
                              {"pfad": "deck/1/play", "kanal": 16, "nr": 14, "platz": 2, "typ": "note", "art": "taste", "name": "Deck 1 Play"},
                              {"pfad": "deck/1/kill/lo", "kanal": 16, "nr": 15, "platz": 2, "art": "taste", "name": "Kill"}]}
    s = lc3.soll(lernen, 2)
    assert s[13] == (21, "fx/3 Cutoff")
    assert s[14] == (lc3.FARBE_AUS, "free"), "a note entry does not light an encoder"
    assert s[15] == (lc3.FARBE_AUS, "free"), "a switch entry on a CC does not either"


def test_box_colour_lights_encoders_in_rgb():
    lernen = {"zuordnungen": [{"pfad": "erz/5/bk/3", "kanal": 16, "nr": 13, "platz": 2, "name": "erz/5 Cutoff", "box": 1},
                              {"pfad": "erz/5/bk/4", "kanal": 16, "nr": 14, "platz": 2, "name": "erz/5 Reso", "box": 12},
                              {"pfad": "erz/5/bk/9", "kanal": 16, "nr": 15, "platz": 2, "name": "erz/5 Nine"}]}
    s = lc3.soll(lernen, 2)
    assert s[13] == (lc3.BOX_FARBEN[0], "erz/5 Cutoff"), "the first box in use is the first colour"
    assert s[14] == (lc3.BOX_FARBEN[1], "erz/5 Reso"), "the colour is the rank of the box among the boxes in use, not its index"
    assert s[15] == (13, "erz/5 Nine"), "without box: the colour of the group as before"
    m = lc3.nachrichten(s, {})
    assert m[0] == bytes([0xF0, 0x00, 0x20, 0x29, 0x02, 0x16, 0x01, 0x53, 13, 127, 0, 0, 0xF7]), "RGB SysEx, index = the CC"


def test_fixed_box_colour_wins_and_the_rank_rule_is_the_fallback():
    """ADR 047: an assignment with `farbe` (the colour of the schema family of its box) is lit with exactly that colour, whatever the rank of its box."""
    lernen = {"zuordnungen": [{"pfad": "erz/5/bk/3", "kanal": 16, "nr": 13, "platz": 2, "name": "Cutoff", "box": 1, "familie": "filter", "farbe": [127, 0, 0]},
                              {"pfad": "erz/5/bk/4", "kanal": 16, "nr": 14, "platz": 2, "name": "Echo", "box": 7, "familie": "echo", "farbe": [0, 0, 127]},
                              {"pfad": "erz/5/bk/5", "kanal": 16, "nr": 15, "platz": 2, "name": "Echo 2", "box": 9, "familie": "echo", "farbe": [0, 0, 32]},
                              {"pfad": "erz/5/bk/6", "kanal": 16, "nr": 16, "platz": 2, "name": "Old", "box": 3},
                              {"pfad": "erz/5/bk/7", "kanal": 16, "nr": 17, "platz": 2, "name": "Bad", "box": 4, "farbe": [128, 0, 0]},
                              {"pfad": "erz/5/bk/8", "kanal": 16, "nr": 18, "platz": 2, "name": "Bad2", "box": 5, "farbe": "red"}]}
    s = lc3.soll(lernen, 2)
    assert s[13] == ((127, 0, 0), "Cutoff") and s[14] == ((0, 0, 127), "Echo") and s[15] == ((0, 0, 32), "Echo 2")
    raenge = lc3.box_raenge(lernen["zuordnungen"], 2)
    assert s[16][0] == lc3.BOX_FARBEN[raenge[3] % len(lc3.BOX_FARBEN)], "no `farbe`: the rank of the box, as before ADR 047"
    assert s[17][0] == lc3.BOX_FARBEN[raenge[4] % len(lc3.BOX_FARBEN)], "an out-of-range colour is ignored"
    assert s[18][0] == lc3.BOX_FARBEN[raenge[5] % len(lc3.BOX_FARBEN)], "a colour that is no triple is ignored"
    assert lc3.fixe_farbe({"farbe": [1, 2, 3]}) == (1, 2, 3) and lc3.fixe_farbe({}) is None and lc3.fixe_farbe({"farbe": [True, 0, 0]}) is None


def test_the_rows_of_a_strip_in_front_are_lit_in_the_family_colours_not_white():
    """ADR 050: GET /lernen gives grp/ret/spur/pm rows `box` and `farbe` (sends yellow, Hall blue, level teal); the LEDs show them, also an entry with `farbe` only."""
    lernen = {"zuordnungen": [{"pfad": "grp/1/send/1", "kanal": 16, "nr": 13, "platz": 2, "name": "Send 1", "box": 0, "familie": "send", "farbe": [127, 127, 0]},
                              {"pfad": "ret/2/hall/decay", "kanal": 16, "nr": 14, "platz": 2, "name": "Decay", "box": 1, "familie": "echo", "farbe": [0, 0, 127]},
                              {"pfad": "grp/1/fader", "kanal": 16, "nr": 15, "platz": 2, "name": "Level", "box": 2, "familie": "output", "farbe": [0, 102, 127]},
                              {"pfad": "pm/fader", "kanal": 16, "nr": 16, "platz": 2, "name": "Level", "familie": "output", "farbe": [0, 102, 127]}]}
    s = lc3.soll(lernen, 2)
    assert [s[n][0] for n in (13, 14, 15, 16)] == [(127, 127, 0), (0, 0, 127), (0, 102, 127), (0, 102, 127)]
    assert all(s[n][0] != lc3.FARBE_SONST for n in (13, 14, 15, 16)), "no strip row stays white"


def test_buttons_take_the_fixed_colour_too():
    lernen = {"zuordnungen": [{"pfad": "erz/5/bk/3", "kanal": 1, "nr": 37, "platz": 2, "name": "x", "box": 6, "farbe": [0, 127, 51]}]}
    assert lc3.soll(lernen, 2)[37] == ((0, 127, 51), None)


def test_buttons_box_white_off():
    lernen = {"zuordnungen": [{"pfad": "erz/5/bk/3", "kanal": 1, "nr": 37, "platz": 2, "name": "x", "box": 6},
                              {"pfad": "deck/1/play", "kanal": 1, "nr": 38, "platz": 2, "art": "taste", "name": "Deck 1 Play"},
                              {"pfad": "deck/1/pfl", "kanal": 1, "nr": 39, "platz": 1, "art": "taste", "name": "other place"},
                              {"pfad": "deck/1/cue", "kanal": 1, "nr": 40, "platz": 2, "typ": "note", "art": "taste", "name": "a note"}]}
    s = lc3.soll(lernen, 2)
    assert s[37] == (lc3.BOX_FARBEN[0], None)
    assert s[38] == (lc3.FARBE_SONST, None), "learned without a box: white"
    assert s[39] == (lc3.FARBE_AUS, None) and s[40] == (lc3.FARBE_AUS, None), "free, another place, or a note: off"
    assert all(s[i] == (lc3.FARBE_AUS, "free") for i in lc3.ENCODER)
    m = lc3.nachrichten(s, {})
    assert bytes([0xB0, 38, 3]) in m and bytes([0xB0, 39, 0]) in m
    assert not any(n[6:8] == bytes([0x04, 37]) or n[6:8] == bytes([0x06, 37]) for n in m if n[0] == 0xF0), "no display message for a button"
    assert lc3.nachrichten(s, s) == []


def test_box_palette_matches_the_page():
    quelle = (Path(__file__).resolve().parents[2] / "ui" / "public" / "device_window.js").read_text(encoding="utf-8")
    m = re.search(r"CTL_FARBEN = \[([^\]]*)\]", quelle)
    assert m, "CTL_FARBEN not found in device_window.js"
    hexe = re.findall(r"#([0-9a-fA-F]{6})", m.group(1))
    assert len(hexe) == len(lc3.BOX_FARBEN), "the page and the LEDs have the same number of box colours (same hues, same order)"
    assert len(set(lc3.BOX_FARBEN)) == len(lc3.BOX_FARBEN)
    led = re.search(r"CTL_LED = \[([^\]]*)\]", quelle)
    assert led, "CTL_LED not found in device_window.js"
    rgb = [tuple(round(int(h[i:i + 2], 16) * 127 / 255) for i in (0, 2, 4)) for h in re.findall(r"#([0-9a-fA-F]{6})", led.group(1))]
    assert rgb == lc3.BOX_FARBEN, "CTL_LED of the page must be BOX_FARBEN scaled to 0..255: the title bars show the LED colours"



def test_page_buttons_step_the_program_and_unknown_presses_are_named():
    assert lc3.programm_schritt(bytes([0xB0, 106, 127])) == -1
    assert lc3.programm_schritt(bytes([0xB0, 107, 127])) == 1
    assert lc3.programm_schritt(bytes([0xB0, 107, 0])) is None      # the release
    assert lc3.programm_schritt(bytes([0xBF, 13, 64])) is None      # an encoder
    assert lc3.unbekannter_druck(bytes([0xB0, 103, 127])) == (1, 103)
    assert lc3.unbekannter_druck(bytes([0xB0, 37, 127])) is None    # a numbered button
    assert lc3.unbekannter_druck(bytes([0xB0, 106, 127])) is None
    assert lc3.unbekannter_druck(bytes([0x90, 12, 127])) is None


def test_values_go_back_to_rested_encoders_only():
    lernen = {"zuordnungen": [{"pfad": "spur/1/bk/13", "kanal": 0, "nr": 13, "platz": 2, "wert": 0.5},
                              {"pfad": "spur/1/bk/11", "kanal": 16, "nr": 14, "platz": 2, "wert": 1},
                              {"pfad": "spur/1/bk/9", "kanal": 0, "nr": 15, "platz": 2},                      # no value known
                              {"pfad": "spur/1/bk/14", "kanal": 0, "nr": 37, "platz": 2, "art": "taste", "wert": 0.25},   # a button
                              {"pfad": "spur/1/bk/2", "kanal": 0, "nr": 16, "platz": 1, "wert": 0.1}]}       # another place
    w = lc3.werte(lernen, 2)
    assert w == {13: 64, 14: 127}
    alle = lc3.wert_nachrichten(w, {}, {}, 100.0)
    assert alle == [(13, bytes([0xBF, 13, 64])), (14, bytes([0xBF, 14, 127]))], "channel 16, the encoder's own CC"
    assert lc3.wert_nachrichten(w, {13: 64, 14: 127}, {}, 100.0) == [], "the device holds these values already"
    assert lc3.wert_nachrichten(w, {13: 10}, {13: 99.5, 14: 98.0}, 100.0) == [(14, bytes([0xBF, 14, 127]))], "an encoder that just moved is left alone"
    assert lc3.encoder_wert(bytes([0xBF, 13, 77])) == (13, 77)
    assert lc3.encoder_wert(bytes([0xB0, 37, 127])) is None, "a button is not an encoder"


def test_program_goes_on_the_display():
    fokus = {"plaetze": [{"platz": 1}, {"platz": 2, "programm": {"nr": 2, "von": 4, "name": "FILTER ENV"}}]}
    assert lc3.programm_von(fokus, 2) == (2, 4, "FILTER ENV")
    assert lc3.programm_von(fokus, 1) is None and lc3.programm_von({}, 2) is None
    assert lc3.programm_zeilen("OSCILLATORS \u00b7 MIXER \u00b7 FILTER \u00b7 TUNE") == ("OSCILLATORS/MIXER", "FILTER / TUNE")
    assert lc3.programm_zeilen("FILTER ENV \u00b7 AMP ENV \u00b7 LFO \u00b7 VOICE \u00b7 AMP") == ("FILTER ENV/AMP ENV", "LFO / VOICE / AMP")
    assert lc3.programm_zeilen("MOD") == ("MOD", "")
    n = lc3.programm_anzeige((2, 4, "MOD \u00b7 A VERY LONG BOX NAME INDEED"))
    assert n[0] == bytes([0xF0, 0x00, 0x20, 0x29, 0x02, 0x16, 0x04, 54, 2, 0xF7])
    assert n[1] == bytes([0xF0, 0x00, 0x20, 0x29, 0x02, 0x16, 0x06, 54, 0]) + b"PROGRAM 2/4" + bytes([0xF7])
    assert n[2] == bytes([0xF0, 0x00, 0x20, 0x29, 0x02, 0x16, 0x06, 54, 1]) + b"MOD" + bytes([0xF7])
    assert n[3] == bytes([0xF0, 0x00, 0x20, 0x29, 0x02, 0x16, 0x06, 54, 2]) + b"A VERY LONG BOX NA" + bytes([0xF7])
    assert n[4] == bytes([0xF0, 0x00, 0x20, 0x29, 0x02, 0x16, 0x04, 54, 0x7F, 0xF7])


def test_display_text_is_the_parameter_name_alone_where_the_server_gives_one():
    lernen = {"zuordnungen": [{"pfad": "spur/1/bk/4", "kanal": 16, "nr": 13, "platz": 2, "name": "synth-mono Cutoff", "anzeige": "Cutoff"},
                              {"pfad": "spur/1/bk/5", "kanal": 16, "nr": 14, "platz": 2, "name": "synth-mono Mod envelope to cutoff amount", "anzeige": "Mod envelope to cutoff amount"}]}
    s = lc3.soll(lernen, 2)
    assert s[13][1] == "Cutoff"
    assert s[14][1] == "Mod envelope to cutoff amount", "the cut at 18 bytes happens on the way out, only for a name that is itself longer"
    assert lc3.anzeige_text(lc3.ANZEIGE_OVERLAY, 0, s[14][1]).endswith(b"Mod envelope to cu\xf7")


def test_positions_told_to_the_kern_are_the_values_sent_to_the_device():
    lernen = {"zuordnungen": [{"pfad": "spur/2/bk/11", "kanal": 0, "nr": 13, "platz": 2, "wert": 0.8},
                              {"pfad": "spur/2/bk/9", "kanal": 16, "nr": 14, "platz": 2, "wert": 0.2},
                              {"pfad": "spur/1/bk/14", "kanal": 0, "nr": 37, "platz": 2, "art": "taste", "wert": 0.25},   # a button: no position
                              {"pfad": "spur/2/bk/2", "kanal": 0, "nr": 15, "platz": 1, "wert": 0.1}]}                      # another place
    sent = {13: 102, 14: 25, 15: 13, 37: 127}
    assert lc3.stellungen(lernen, 2, sent) == [{"pfad": "spur/2/bk/11", "wert": 102 / 127}, {"pfad": "spur/2/bk/9", "wert": 25 / 127}]
    assert lc3.stellungen(lernen, 2, {}) == [], "nothing sent, nothing told (a device without feedback behaves as before)"


def test_the_kern_is_told_after_the_values_went_out(monkeypatch):
    posted = []

    class Antwort:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return b"{}"

    def fake(req, timeout):
        posted.append((req.full_url, req.get_method(), req.data))
        return Antwort()

    monkeypatch.setattr(lc3.urllib.request, "urlopen", fake)
    lc3.melde_stellungen([{"pfad": "spur/2/bk/11", "wert": 0.5}])
    assert posted == [(lc3.SEITE + "/controller/stellung", "POST", b'{"stellungen": [{"pfad": "spur/2/bk/11", "wert": 0.5}]}')]
    lc3.melde_stellungen([])
    assert len(posted) == 1, "an empty list is not posted"


# ---- recentring of endless encoders (the end clamp) ----
ENDLOS = {"zuordnungen": [{"pfad": "spur/1/bk/1", "kanal": 16, "nr": 13, "platz": 2, "wert": 0.9, "endlos": True},
                          {"pfad": "spur/1/bk/2", "kanal": 16, "nr": 14, "platz": 2, "wert": 0.5, "endlos": True},
                          {"pfad": "strom/1/rack/pitch", "kanal": 16, "nr": 15, "platz": 2, "wert": 0.25},        # not endless: a real position
                          {"pfad": "spur/1/bk/3", "kanal": 16, "nr": 16, "platz": 2, "endlos": True},               # no value known
                          {"pfad": "spur/1/bk/4", "kanal": 16, "nr": 17, "platz": 1, "endlos": True}]}              # another place


def test_endless_encoders_are_parked_at_the_middle_the_others_get_their_value():
    assert lc3.werte(ENDLOS, 2) == {13: 64, 14: 64, 15: 32, 16: 64}
    assert lc3.endlos_pfade(ENDLOS, 2) == {13: "spur/1/bk/1", 14: "spur/1/bk/2", 16: "spur/1/bk/3"}


def test_recentre_needed_only_outside_the_band_at_its_edges():
    e = {13: "spur/1/bk/1"}
    assert [lc3.mitte_noetig(13, v, e) for v in (0, 15, 16, 64, 111, 112, 127)] == [True, True, False, False, False, True, True]
    assert lc3.mitte_noetig(14, 127, e) is False, "an encoder that is not endless is never recentred"
    assert lc3.BAND == (16, 111) and lc3.MITTE == 64


def test_after_a_rest_the_encoder_is_parked_and_the_core_is_told_the_same_position():
    w = lc3.werte(ENDLOS, 2)
    assert lc3.wert_nachrichten(w, {13: 100, 14: 64}, {13: 50.0}, 100.0)[0] == (13, bytes([0xBF, 13, 64]))
    assert lc3.wert_nachrichten(w, {13: 64, 14: 64, 15: 32, 16: 64}, {}, 100.0) == [], "already parked: nothing sent"
    assert lc3.wert_nachrichten(w, {13: 100}, {13: 99.5}, 100.0) == [(14, bytes([0xBF, 14, 64])), (15, bytes([0xBF, 15, 32])), (16, bytes([0xBF, 16, 64]))], "no park while it moves"
    assert {"pfad": "spur/1/bk/1", "wert": 64 / 127} in lc3.stellungen(ENDLOS, 2, {13: 64})


def test_loop_recentres_at_the_band_edge_and_tells_the_core_first(monkeypatch):
    import test_lc3_track as T
    ereignisse = []
    lernen = dict(T.LERNEN, zuordnungen=[{"pfad": "spur/1/bk/1", "kanal": 16, "nr": 13, "platz": 2, "endlos": True}])
    monkeypatch.setattr(lc3.alsa_seq, "Client", T.FalschesGeraet)
    monkeypatch.setattr(lc3, "melde_stellungen", lambda liste: ereignisse.append(("stellung", liste)))
    stop = T.threading.Event()
    t = T.threading.Thread(target=lc3.lauf, args=(stop, lambda *a: None),
                           kwargs={"hole": lambda: lernen, "takt": 0.05, "schalte": lambda *a: None, "fokus": lambda: T.FOKUS, "track": lambda r: T.ANTWORT}, daemon=True)
    t.start()
    try:
        assert T.warte(lambda: T.FalschesGeraet.letztes is not None and lc3.daw_modus(True) in T.FalschesGeraet.letztes.gesendet)
        dev = T.FalschesGeraet.letztes
        assert T.warte(lambda: bytes([0xBF, 13, 64]) in dev.gesendet), "parked at the start (position unknown)"
        vor = len(dev.gesendet)
        dev.fuettere(bytes([0xBF, 13, 111]))   # inside the band: left alone
        time.sleep(0.3)
        assert bytes([0xBF, 13, 64]) not in dev.gesendet[vor:]
        dev.fuettere(bytes([0xBF, 13, 112]))   # outside: recentre
        assert T.warte(lambda: bytes([0xBF, 13, 64]) in dev.gesendet[vor:])
    finally:
        T.beende(stop, t)
    assert ("stellung", [{"pfad": "spur/1/bk/1", "wert": 64 / 127}]) in ereignisse, "the core is told the same position"


# ---- the value as text on the display (ADR 048) ----
TEXTE = {"zuordnungen": [{"pfad": "spur/1/bk/3", "kanal": 16, "nr": 13, "platz": 2, "name": "Cutoff", "anzeige": "Cutoff", "wert": 0.5, "text": "4.3 kHz"},
                         {"pfad": "spur/1/bk/4", "kanal": 16, "nr": 14, "platz": 2, "name": "Decay", "anzeige": "Decay", "wert": 0.25, "text": "450 ms"},
                         {"pfad": "rack/1/m1", "kanal": 16, "nr": 15, "platz": 2, "name": "Macro", "wert": 0.5},               # no text: the number stays
                         {"pfad": "spur/1/bk/5", "kanal": 16, "nr": 16, "platz": 2, "name": "Empty", "text": "  "},           # blank text: no text
                         {"pfad": "spur/1/bk/6", "kanal": 16, "nr": 17, "platz": 1, "name": "Other", "text": "1 %"},         # another place
                         {"pfad": "xfader", "kanal": 1, "nr": 18, "platz": 2, "name": "xfader", "text": "50 %"},              # not an encoder of DAW mode
                         {"pfad": "deck/1/play", "kanal": 16, "nr": 19, "platz": 2, "art": "taste", "text": "ON"}]}            # a button, not an encoder


def sysex(ziel, feld, text):
    return bytes([0xF0, 0x00, 0x20, 0x29, 0x02, 0x16, 0x06, ziel, feld]) + text.encode() + bytes([0xF7])


def konfig(ziel, wert):
    return bytes([0xF0, 0x00, 0x20, 0x29, 0x02, 0x16, 0x04, ziel, wert, 0xF7])


def test_value_texts_only_for_the_encoders_of_the_place_that_carry_one():
    assert lc3.wert_texte(TEXTE, 2) == {13: "4.3 kHz", 14: "450 ms"}
    assert lc3.wert_texte(TEXTE, 1) == {17: "1 %"}
    assert lc3.wert_texte({}, 2) == {}
    assert lc3.wert_texte({"zuordnungen": [dict(TEXTE["zuordnungen"][0], text=7)]}, 2) == {}, "a text that is no string is no text"
    zweimal = {"zuordnungen": [TEXTE["zuordnungen"][0], dict(TEXTE["zuordnungen"][0], text=None)]}
    assert lc3.wert_texte(zweimal, 2) == {}, "the later entry of a CC decides, as soll() does"


def test_an_encoder_with_a_text_is_set_up_as_name_plus_text_the_others_keep_the_number():
    s = lc3.soll(TEXTE, 2)
    alle = lc3.nachrichten(s, {}, lc3.wert_texte(TEXTE, 2), {})
    assert konfig(13, 0x41) in alle and sysex(13, 0, "Cutoff") in alle and sysex(13, 1, "4.3 kHz") in alle
    assert alle.index(konfig(13, 0x41)) < alle.index(sysex(13, 0, "Cutoff")) < alle.index(sysex(13, 1, "4.3 kHz")), "arrangement first, then the fields"
    assert konfig(14, 0x41) in alle and sysex(14, 1, "450 ms") in alle
    assert konfig(15, 0x44) in alle and not any(n[:9] == bytes([0xF0, 0, 0x20, 0x29, 2, 0x16, 6, 15, 1]) for n in alle), "no text: arrangement 4, no value field"
    assert konfig(16, 0x44) in alle, "a blank text is no text"
    assert len(alle) == 16 + 8 + 2 * 3 + 14 * 2, "16 encoder LEDs and 8 button LEDs, two encoders with config + name + text, 14 with config + name"


def test_only_the_value_field_is_sent_when_just_the_text_changed():
    s = lc3.soll(TEXTE, 2)
    alt = lc3.wert_texte(TEXTE, 2)
    neu = {**alt, 13: "4.4 kHz"}
    assert lc3.nachrichten(s, s, neu, alt) == [sysex(13, 1, "4.4 kHz")]
    assert lc3.nachrichten(s, s, alt, alt) == []
    assert lc3.nachrichten(s, s) == [] and lc3.nachrichten(s, s, None, None) == []


def test_the_arrangement_follows_the_text_and_the_name_is_sent_again():
    s = lc3.soll(TEXTE, 2)
    mit = lc3.wert_texte(TEXTE, 2)
    ohne = {k: v for k, v in mit.items() if k != 14}
    weg = lc3.nachrichten(s, s, ohne, mit)
    assert weg == [konfig(14, 0x44), sysex(14, 0, "Decay")], "the text went: back to the number, the name stays"
    da = lc3.nachrichten(s, s, mit, ohne)
    assert da == [konfig(14, 0x41), sysex(14, 0, "Decay"), sysex(14, 1, "450 ms")]
    umbenannt = dict(s)
    umbenannt[13] = (s[13][0], "Reso")
    assert lc3.nachrichten(umbenannt, s, mit, mit) == [konfig(13, 0x41), sysex(13, 0, "Reso"), sysex(13, 1, "4.3 kHz")], "a new name sends the config and both fields"


def test_the_value_text_is_cut_to_the_display_and_ascii():
    t = lc3.anzeige_text(13, 1, "±12 st wie sehr lang geschrieben")
    assert t[-1] == 0xF7 and len(t) == 9 + lc3.TEXT_MAX + 1 and all(0x20 <= b <= 0x7E for b in t[9:-1])


def test_the_loop_asks_faster_after_an_encoder_moved_and_sends_the_text(monkeypatch):
    import test_lc3_track as T
    lernen = dict(T.LERNEN, zuordnungen=[{"pfad": "spur/1/bk/1", "kanal": 16, "nr": 13, "platz": 2, "name": "Cutoff", "wert": 0.5, "text": "4.3 kHz"}])
    monkeypatch.setattr(lc3.alsa_seq, "Client", T.FalschesGeraet)
    monkeypatch.setattr(lc3, "melde_stellungen", lambda liste: None)
    runden = []

    def hole():
        runden.append(time.monotonic())
        return lernen
    stop = T.threading.Event()
    t = T.threading.Thread(target=lc3.lauf, args=(stop, lambda *a: None),
                           kwargs={"hole": hole, "takt": 1.0, "schalte": lambda *a: None, "fokus": lambda: T.FOKUS, "track": lambda r: T.ANTWORT}, daemon=True)
    t.start()
    try:
        assert T.warte(lambda: T.FalschesGeraet.letztes is not None and sysex(13, 1, "4.3 kHz") in T.FalschesGeraet.letztes.gesendet), "arrangement 1 and its text went out"
        dev = T.FalschesGeraet.letztes
        assert konfig(13, 0x41) in dev.gesendet
        time.sleep(1.1)   # the quiet round is a second
        vor = len(runden)
        dev.fuettere(bytes([0xBF, 13, 70]))
        time.sleep(1.0)
        assert len(runden) - vor >= 3, "an encoder was turned: the page is asked about every 0.3 s"
        lernen["zuordnungen"][0]["text"] = "4.4 kHz"
        assert T.warte(lambda: sysex(13, 1, "4.4 kHz") in dev.gesendet, 2.0), "the new text goes to the value field alone"
    finally:
        T.beende(stop, t)
