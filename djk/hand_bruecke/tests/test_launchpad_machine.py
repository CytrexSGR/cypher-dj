# Tests of the Launchpad machine grid (RAWLINE pattern builder): fake MIDI device, fake page, no hardware, no network.
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import shared as geteilt  # noqa: E402
import launchpad as lp  # noqa: E402
import launchpad_machine as lpm  # noqa: E402


def vorn(typ="rawline", muster=None, wartend=None, belegt=(1, 1, 0, 0), platz=2, fill=False, modell="rawline", schritt_tasten=False, nr=1):
    return {"platz": platz, "nr": nr, "typ": typ, "modell": modell, "schritt_tasten": schritt_tasten, "klang": "x", "spielt": muster is not None, "muster": muster, "wartend": wartend,
            "belegt": [bool(b) for b in list(belegt) + [0] * (16 - len(belegt))], "offen": False, "fill": fill}


def schritte(slot=1, lauf=None, an=(0, 2), okt=None):
    okt = okt or {}
    return {"platz": 2, "slot": slot, "typ": "rawline", "modell": "rawline", "arten": ["an", "acc", "slide", "okt", "ton"], "laenge": 16, "belegt": True, "lauf": lauf,
            "schritte": [{"an": i in an, "ton": 36, "okt": okt.get(i, 0), "acc": 1 if i == 0 else 0, "slide": 1 if i == 2 else 0} for i in range(16)]}


def pad(reihe_oben, spalte, vel=100):
    return bytes([0x90, lpm.pad_index(reihe_oben, spalte), vel])


def cc(nr, wert=127):
    return bytes([0xB0, nr, wert])


def neu(v=None, s=None):
    geteilt.GETEILT.vorn(None)
    m = lpm.MaschinenRaster()
    m.setze_vorn(v if v is not None else vorn())
    m.setze_schritte(s if s is not None else schritte())
    return m


def test_press_decoding_by_block():
    assert lpm.ereignis(pad(0, 0)) == ("schritt", 1)
    assert lpm.ereignis(pad(0, 7)) == ("schritt", 8)
    assert lpm.ereignis(pad(1, 0)) == ("schritt", 9)
    assert lpm.ereignis(pad(1, 7)) == ("schritt", 16)
    assert lpm.ereignis(pad(2, 3)) == ("acc", 4)
    assert lpm.ereignis(pad(3, 3)) == ("acc", 12)
    assert lpm.ereignis(pad(4, 0)) == ("slide", 1)
    assert lpm.ereignis(pad(5, 7)) == ("slide", 16)
    assert lpm.ereignis(pad(6, 0)) == ("okt", 1)
    assert lpm.ereignis(pad(7, 7)) == ("okt", 16)
    assert lpm.ereignis(pad(0, 0, vel=0)) is None, "a release of a pad is nothing"
    assert lpm.ereignis(cc(89)) == ("folge", 0) and lpm.ereignis(cc(19)) == ("folge", 7)
    assert lpm.ereignis(cc(91)) == ("taste", 91, True) and lpm.ereignis(cc(93, 0)) == ("taste", 93, False)
    assert lpm.ereignis(bytes([0xF8])) is None


def test_step_press_selects_and_toggles():
    m = neu()
    posts, neu_lesen = m.druck(pad(1, 2))   # step 11
    assert posts == [("/maschine/schritt_aendern", {"platz": 2, "slot": 1, "schritt": 11, "art": "an", "spur": 1})] and neu_lesen
    assert geteilt.GETEILT.schritt() == 11, "the Launchkey sees the selected step"
    assert geteilt.GETEILT.ziel(vorn()) == (2, 1, 11, 1)


def test_accent_slide_octave_presses():
    m = neu()
    assert m.druck(pad(3, 1))[0] == [("/maschine/schritt_aendern", {"platz": 2, "slot": 1, "schritt": 10, "art": "acc", "spur": 1})]
    assert m.druck(pad(4, 0))[0][0][1]["art"] == "slide"
    assert m.druck(pad(7, 7))[0] == [("/maschine/schritt_aendern", {"platz": 2, "slot": 1, "schritt": 16, "art": "okt", "spur": 1})]
    assert geteilt.GETEILT.schritt() is None, "only the step rows select a step"


def test_slot_press_chooses_the_slot_and_does_not_launch_page_flip_reaches_9_to_16():
    m = neu()
    assert m.druck(cc(79)) == ([], True)   # slot 2
    assert m.slot() == 2 and m.lese_pfad() == "/maschine/schritte_lesen?platz=2&slot=2&spur=1"
    m.druck(cc(96))
    m.druck(cc(89))   # slot 9
    assert m.slot() == 9
    m.druck(cc(96))
    assert m.druck(cc(19))[1] and m.slot() == 8


def test_changing_the_slot_forgets_the_selected_step():
    m = neu()
    m.druck(pad(0, 4))
    assert geteilt.GETEILT.schritt() == 5
    m.druck(cc(79))
    assert geteilt.GETEILT.schritt() is None


def test_transport_acts_on_the_unit_in_front_and_play_needs_a_filled_slot():
    m = neu(v=vorn("rb338", nr=2, belegt=(1, 1)), s={**schritte(), "modell": "rb"})
    assert m.druck(cc(91))[0] == [("/maschine/start", {"platz": 2, "muster": 1, "spur": 2})]
    assert m.druck(cc(92))[0] == [("/maschine/stopp", {"platz": 2, "spur": 2})]
    m.druck(cc(49))   # slot 5, empty
    assert m.druck(cc(91))[0] == [], "the housing disables its start key on an empty slot"
    m.druck(cc(95))
    assert m.druck(cc(89))[0] == [("/maschine/muster", {"platz": 2, "aktion": "kopieren", "muster": 5, "nach": 1, "spur": 2, "nach_spur": 2})]


def test_transport_row_calls_the_routes_of_the_full_view():
    m = neu()
    m.druck(cc(79))   # edit slot 2
    assert m.druck(cc(91))[0] == [("/maschine/start", {"platz": 2, "muster": 2, "spur": 1})]
    assert m.druck(cc(91, 0))[0] == [], "a release does nothing"
    assert m.druck(cc(92))[0] == [("/maschine/stopp", {"platz": 2, "spur": 1})]


def test_fill_while_held_and_latch():
    m = neu()
    assert m.druck(cc(93))[0] == [("/maschine/fill", {"platz": 2, "an": 1})]
    assert m.druck(cc(93, 0))[0] == [("/maschine/fill", {"platz": 2, "an": 0})]
    assert m.druck(cc(94))[0] == [("/maschine/fill", {"platz": 2, "an": 1})], "latch on"
    m.setze_vorn(vorn(fill=True))   # the server reports it
    assert m.druck(cc(93))[0] == [] and m.druck(cc(93, 0))[0] == [], "fill held while latched changes nothing"
    assert m.druck(cc(94))[0] == [("/maschine/fill", {"platz": 2, "an": 0})], "latch off"


def test_latch_lamp_follows_the_server_fill_not_a_local_guess():
    m = neu(v=vorn(fill=False))
    m.druck(cc(94))
    m.setze_vorn(vorn(fill=False))   # the server refused or the fill was switched off elsewhere
    assert m.leds()[94] == lpm.skaliert(lpm.TASTEN[94], 0.15)
    m.setze_vorn(vorn(fill=True))
    assert m.leds()[94] == lpm.TASTEN[94]
    assert m.druck(cc(94))[0] == [("/maschine/fill", {"platz": 2, "an": 0})]


def test_armed_copy_fill_and_page_do_not_survive_a_machine_or_unit_switch():
    m = neu()
    m.druck(cc(95))
    m.druck(cc(93))
    assert m.kopieren and m.fill_gehalten
    m.setze_vorn(vorn(nr=2, modell="rb"))
    assert not m.kopieren and not m.fill_gehalten
    m.druck(cc(95))
    m.setze_vorn(vorn(platz=3))
    assert not m.kopieren
    m.druck(cc(95))
    m.setze_vorn(None)
    assert not m.kopieren


def test_slot_page_follows_the_edit_slot_also_when_chosen_elsewhere():
    m = neu(v=vorn(belegt=(1, 0, 0, 0, 0, 0, 0, 0, 1)))
    assert m.leds()[89] == lpm.WEISS
    geteilt.GETEILT.waehle_slot(10)   # the Launchkey pads
    f = m.leds()
    assert m.seite == 1 and f[79] == lpm.WEISS, "slot 10 is the second right-column pad of page 2"
    geteilt.GETEILT.waehle_slot(2)
    m.leds()
    assert m.seite == 0
    m.druck(cc(96))
    assert m.seite == 1, "the page key still flips by hand"


def test_the_shared_slot_change_forgets_the_step_when_the_playing_pattern_moves():
    g = geteilt.Geteilt()
    v1 = vorn(muster=1)
    g.vorn(2, 1)
    assert g.slot(v1) == 1
    g.waehle_schritt(4)
    assert g.slot(vorn(muster=1)) == 1 and g.schritt() == 4
    assert g.slot(vorn(muster=2)) == 2 and g.schritt() is None, "implicit slot change"
    g.waehle_schritt(3)
    g.vorn(2, 1)
    assert g.schritt() == 3, "the second bridge reporting the same unit clears nothing"
    g.vorn(2, 2)
    assert g.schritt() is None
    g.waehle_schritt(2)
    g.vorn(2, 2)
    assert g.schritt() == 2


def test_a_refused_step_write_forgets_the_step_and_flashes_the_pad_red():
    m = neu()
    m.druck(pad(0, 4))
    assert geteilt.GETEILT.schritt() == 5
    m.abgelehnt("/maschine/schritt_aendern", {"platz": 2, "slot": 1, "schritt": 5, "art": "an", "spur": 1}, 10.0)
    assert geteilt.GETEILT.schritt() is None
    assert m.leds(10.1)[lpm.pad_index(0, 4)] == lpm.ROT
    assert m.leds(11.0)[lpm.pad_index(0, 4)] != lpm.ROT, "only briefly"
    m.abgelehnt("/maschine/schritt_aendern", {"platz": 2, "slot": 1, "schritt": 3, "art": "acc", "spur": 1}, 20.0)
    assert m.leds(20.1)[lpm.pad_index(2, 2)] == lpm.ROT


# -- step pages -----------------------------------------------------------------------------------------------------------------------
def lang(n, **kw):
    s = schritte(**kw)
    s["laenge"] = n
    s["schritte"] = [{"an": i % 2 == 0, "ton": 36, "okt": 0, "acc": 1 if i == 20 else 0, "slide": 0} for i in range(n)]
    return s


def test_cc98_pages_through_the_steps_of_a_long_cell_and_wraps():
    m = neu(s=lang(40))
    assert m.blatt == 0
    assert m.druck(cc(98)) == ([], False) and m.blatt == 1
    m.druck(cc(98))
    assert m.blatt == 2
    m.druck(cc(98))
    assert m.blatt == 0, "wraps"
    m2 = neu(s=lang(16))
    m2.druck(cc(98))
    assert m2.blatt == 0, "a 16-step cell has one page"


def test_presses_use_the_page_offset_on_every_row():
    m = neu(s=lang(40))
    m.druck(cc(98))
    posts, _ = m.druck(pad(0, 1))
    assert posts == [("/maschine/schritt_aendern", {"platz": 2, "slot": 1, "schritt": 18, "art": "an", "spur": 1})]
    assert geteilt.GETEILT.schritt() == 18
    assert m.druck(pad(2, 4))[0][0][1]["schritt"] == 21 and m.druck(pad(2, 4))[0][0][1]["art"] == "acc"
    assert m.druck(pad(7, 7))[0][0][1]["schritt"] == 32
    m.druck(cc(98))
    assert m.druck(pad(0, 7))[0][0][1]["schritt"] == 40
    assert m.druck(pad(1, 0)) == ([], False), "step 41 is beyond a cell of 40"


def test_leds_show_the_page_the_playhead_and_the_selection_only_on_their_page():
    m = neu(s=lang(40, lauf=18))
    f = m.leds()
    assert f[lpm.pad_index(0, 0)] == lpm.AN_SCHRITT and f[lpm.pad_index(0, 2)] == lpm.AN_SCHRITT and lpm.WEISS not in [f[lpm.pad_index(r, c)] for r in (0, 1) for c in range(8)]
    sel_farbe = f[98]
    m.druck(cc(98))
    f = m.leds()
    assert f[lpm.pad_index(0, 2)] == lpm.WEISS, "step 19 plays, it is on page 2"
    assert f[98] != sel_farbe, "the colour of CC98 shows the page"
    assert f[lpm.pad_index(2, 4)] == lpm.ACC, "step 21 has the accent"
    geteilt.GETEILT.waehle_schritt(18)
    f = m.leds()
    assert f[lpm.pad_index(0, 1)] == lpm.GEW_AUS and f[lpm.pad_index(0, 0)] == lpm.AN_SCHRITT
    m.druck(cc(98))   # page 3: steps 33..40, the selected step 18 is not on it
    f = m.leds()
    assert lpm.GEW_AUS not in [f[lpm.pad_index(r, c)] for r in (0, 1) for c in range(8)] and lpm.GEW_AN not in [f[lpm.pad_index(r, c)] for r in (0, 1) for c in range(8)]
    assert f[lpm.pad_index(1, 0)] == lpm.DUNKEL, "a short last page: the rest is dark"


def test_the_page_resets_with_the_unit_and_is_cut_back_to_the_cell():
    m = neu(s=lang(40))
    m.druck(cc(98))
    m.druck(cc(98))
    assert m.blatt == 2
    m.setze_schritte(lang(20))   # a shorter cell: page 3 does not exist any more
    assert m.leds()[lpm.pad_index(0, 0)] == lpm.AN_SCHRITT and m.blatt == 1
    m.setze_vorn(vorn(nr=2))
    assert m.blatt == 0



def test_copy_is_armed_then_the_next_slot_is_the_target():
    m = neu()
    assert m.druck(cc(95))[0] == [] and m.kopieren
    posts, neu_lesen = m.druck(cc(69))   # slot 3
    assert posts == [("/maschine/muster", {"platz": 2, "aktion": "kopieren", "muster": 1, "nach": 3, "spur": 1, "nach_spur": 1})] and neu_lesen
    assert not m.kopieren and m.slot() == 1, "the edit slot stays"
    m.druck(cc(95))
    assert m.druck(cc(89))[0] == [] and not m.kopieren, "copy onto itself is dropped"


def test_nothing_acts_without_a_rawline_in_front():
    m = neu(v=vorn("loopdeck"))
    assert not m.aktiv() and m.druck(pad(0, 0)) == ([], False) and m.druck(cc(91)) == ([], False)
    assert set(m.leds().values()) == {(0, 0, 0)}
    m = neu(v=vorn(), s=schritte())
    m.setze_vorn(None)
    assert not m.aktiv() and m.druck(cc(91)) == ([], False)


def test_the_same_grid_builds_a_lowline_pattern():
    m = neu(v=vorn("lowline"), s={**schritte(an=(0, 2), okt={2: -1}), "typ": "lowline"})
    assert m.aktiv()
    assert m.druck(pad(0, 1)) == ([("/maschine/schritt_aendern", {"platz": 2, "slot": 1, "schritt": 2, "art": "an", "spur": 1})], True)
    assert m.druck(pad(2, 0)) == ([("/maschine/schritt_aendern", {"platz": 2, "slot": 1, "schritt": 1, "art": "acc", "spur": 1})], True)
    assert m.druck(pad(5, 2)) == ([("/maschine/schritt_aendern", {"platz": 2, "slot": 1, "schritt": 11, "art": "slide", "spur": 1})], True)
    assert m.druck(pad(6, 0)) == ([("/maschine/schritt_aendern", {"platz": 2, "slot": 1, "schritt": 1, "art": "okt", "spur": 1})], True)
    assert m.druck(cc(91)) == ([("/maschine/start", {"platz": 2, "muster": 1, "spur": 1})], False)
    led = m.leds()
    assert led[lpm.pad_index(0, 0)] == lpm.AN_SCHRITT and led[lpm.pad_index(6, 2)] == lpm.OKT[-1]


def test_leds_steps_accent_slide_octave_and_the_playing_step():
    m = neu(s=schritte(lauf=2, an=(0, 2, 5), okt={0: 1, 2: -1}))
    f = m.leds()
    assert f[lpm.pad_index(0, 0)] == lpm.AN_SCHRITT and f[lpm.pad_index(0, 1)] == lpm.AUS_SCHRITT
    assert f[lpm.pad_index(0, 2)] == lpm.WEISS, "the playing step is white"
    assert f[lpm.pad_index(2, 0)] == lpm.ACC and f[lpm.pad_index(2, 2)] == lpm.ACC_SCHWACH
    assert f[lpm.pad_index(4, 2)] == lpm.SLIDE and f[lpm.pad_index(4, 0)] == lpm.SLIDE_SCHWACH
    assert [f[lpm.pad_index(6, c)] for c in (0, 2, 5)] == [lpm.OKT[1], lpm.OKT[-1], lpm.OKT[0]], "up, down, normal"
    assert f[lpm.pad_index(6, 1)] == lpm.DUNKEL and f[lpm.pad_index(2, 1)] == lpm.DUNKEL, "a rest has no accent or octave"
    assert f[lpm.pad_index(1, 0)] == lpm.AUS_SCHRITT, "the lower step row is step 9"
    assert f[lpm.pad_index(3, 5)] == lpm.DUNKEL


def test_leds_selected_step_and_slots_and_keys():
    m = neu(v=vorn(muster=2, wartend=3, belegt=(1, 1, 1, 1, 0)), s=schritte(slot=1))
    m.druck(cc(89))   # edit slot 1 while slot 2 plays
    m.setze_schritte(schritte(slot=1))
    m.druck(pad(0, 4))   # select step 5 (a rest)
    f = m.leds()
    assert f[lpm.pad_index(0, 4)] == lpm.GEW_AUS
    rechts = [f[c] for c in lpm.RECHTS]
    assert rechts[0] == lpm.WEISS, "the slot being edited"
    assert rechts[1] == lpm.FOLGE_SPIELT and rechts[2] == lpm.FOLGE_WARTET and rechts[3] == lpm.FOLGE_BELEGT and rechts[4] == lpm.FOLGE_LEER
    assert f[lpm.PLAY] == lpm.TASTEN[lpm.PLAY] and f[lpm.STOPP] == lpm.TASTEN[lpm.STOPP], "lit while a pattern plays"
    assert f[lpm.FILL] == lpm.skaliert(lpm.TASTEN[lpm.FILL], 0.15)


def test_read_of_another_slot_is_not_shown():
    m = neu(s=schritte(slot=5))
    f = m.leds()
    assert f[lpm.pad_index(0, 0)] == lpm.AUS_SCHRITT, "the steps of slot 5 do not belong to slot 1"


def test_every_control_has_an_entry_so_a_mode_switch_clears_the_old_picture():
    m = neu()
    assert set(lp.alle_leds()) <= set(m.leds())


class FakeGeraet:
    def __init__(self):
        self.gesendet, self.eingang, self.zustand = [], [], "new"

    def da(self):
        z, self.zustand = self.zustand, "kept"
        return z

    def senden(self, d):
        self.gesendet.append(d)

    def lesen(self):
        a, self.eingang = self.eingang, []
        return a

    def schliessen(self):
        pass


class FakeTakt:
    def beat(self, bpm, jetzt):
        return None


def warte(bedingung, n=300):
    for _ in range(n):
        if bedingung():
            return True
        time.sleep(0.01)
    return False


def test_loop_machine_mode_press_posts_and_falls_back_to_the_seq_deck():
    geteilt.GETEILT.vorn(None)
    g, posts, stop = FakeGeraet(), [], threading.Event()
    zustand = {"v": vorn()}
    t = threading.Thread(target=lp.lauf, kwargs=dict(
        stop=stop, log=lambda *a: None, geraet=g, hole=lambda: None, schreibe=lambda *a: None, takt=FakeTakt(), bpm=lambda: 120.0, tick=0.005,
        vorn=lambda: zustand["v"], schritte=lambda pfad: schritte(), post=lambda pfad, k: posts.append((pfad, k))))
    t.start()
    assert warte(lambda: len(g.gesendet) > 3)
    g.eingang.append(pad(0, 1))   # step 2
    assert warte(lambda: posts), "the press reached the page"
    assert posts[0] == ("/maschine/schritt_aendern", {"platz": 2, "slot": 1, "schritt": 2, "art": "an", "spur": 1})
    gesehen = len(g.gesendet)
    zustand["v"] = None   # the machine goes: back to the SEQ deck, every LED is drawn again (dark here: no deck)
    assert warte(lambda: len(g.gesendet) > gesehen)
    stop.set()
    t.join(3)
    assert g.gesendet[-1] == lp.programmer_modus(False)


def test_step_keys_key_toggles_the_studio_switch_and_lights_while_on():
    m = neu(v=vorn(schritt_tasten=False))
    assert m.druck(cc(97)) == ([("/maschine/schritt_tasten", {"an": True})], False)
    assert m.druck(cc(97, 0)) == ([], False), "a release is nothing"
    assert m.leds()[97] == lpm.skaliert(lpm.TASTEN[97], 0.15), "dim while off"
    m.setze_vorn(vorn(schritt_tasten=True))
    assert m.leds()[97] == lpm.TASTEN[97], "lit while on"
    assert m.druck(cc(97)) == ([("/maschine/schritt_tasten", {"an": False})], False)
    assert m.druck(cc(98)) == ([], False), "98 is the step page: nothing to post"


def _fremd(typ, modell, arten, nr=1, laenge=16):
    v = vorn(typ, modell=modell, nr=nr)
    return neu(v=v, s={**schritte(), "typ": typ, "modell": modell, "arten": arten, "laenge": laenge})


def test_takt_unit_has_steps_and_accent_only_the_other_rows_are_dark_and_dead():
    m = _fremd("takt16", "takt", ["an", "acc", "ton"], nr=5)
    assert m.druck(pad(0, 1)) == ([("/maschine/schritt_aendern", {"platz": 2, "slot": 1, "schritt": 2, "art": "an", "spur": 5})], True)
    assert m.druck(pad(2, 0))[0][0][1]["art"] == "acc"
    assert m.druck(pad(4, 0)) == ([], False) and m.druck(pad(6, 0)) == ([], False), "no slide or octave on a TAKT trig"
    f = m.leds()
    assert f[lpm.pad_index(2, 0)] == lpm.ACC
    assert all(f[lpm.pad_index(r, c)] == lpm.DUNKEL for r in (4, 5, 6, 7) for c in range(8))
    assert m.lese_pfad().endswith("&spur=5")


def test_rb_unit_has_every_lane_and_a_short_cell_darkens_the_rest():
    m = _fremd("rb338", "rb", ["an", "acc", "slide", "okt", "ton"], nr=2, laenge=8)
    assert m.druck(pad(6, 0))[0][0][1]["art"] == "okt"
    assert m.druck(pad(1, 0)) == ([], False), "step 9 is beyond a cell of 8 steps"
    assert m.leds()[lpm.pad_index(1, 0)] == lpm.DUNKEL


def test_unit_without_step_model_shows_no_steps_but_slots_and_keys_work():
    m = neu(v=vorn("frei", modell=None))
    m.setze_schritte(None)
    assert m.lese_pfad() is None
    assert m.druck(pad(0, 0)) == ([], False)
    assert m.druck(cc(91))[0][0][0] == "/maschine/start"
    assert m.druck(cc(89)) == ([], True)
    assert all(m.leds()[lpm.pad_index(r, c)] == lpm.DUNKEL for r in range(8) for c in range(8))


def test_loop_refused_step_write_flashes_the_pad_red_and_drops_the_selection():
    geteilt.GETEILT.vorn(None)
    g, stop = FakeGeraet(), threading.Event()

    def abgelehnt(pfad, k):
        raise OSError("409 euklid_an")

    t = threading.Thread(target=lp.lauf, kwargs=dict(
        stop=stop, log=lambda *a: None, geraet=g, hole=lambda: None, schreibe=lambda *a: None, takt=FakeTakt(), bpm=lambda: 120.0, tick=0.005,
        vorn=lambda: vorn(), schritte=lambda pfad: schritte(), post=abgelehnt))
    t.start()
    assert warte(lambda: len(g.gesendet) > 3)
    g.eingang.append(pad(0, 1))
    rot = lp.led_nachrichten({lpm.pad_index(0, 1): lpm.ROT}, {})[0]
    assert warte(lambda: rot in g.gesendet), "the pad went red"
    stop.set()
    t.join(3)
    assert geteilt.GETEILT.schritt() is None


def test_a_held_fill_is_switched_off_on_the_place_it_was_held_on():
    for front in (vorn(nr=2, modell="rb"), vorn(platz=3), None):
        m = neu()
        m.druck(cc(93))
        assert m.setze_vorn(front) == [("/maschine/fill", {"platz": 2, "an": 0})], front
        assert m.druck(cc(93, 0))[0] == []
    assert neu().setze_vorn(vorn(nr=2)) == [], "nothing held, nothing to switch off"
    m = neu()
    m.druck(cc(93))
    assert m.setze_vorn(vorn()) == [], "the same front keeps the fill"
