# The two pages of the APC20 that he switches by hand (apc_pages.py): the dub desk and the groove machine in front. Fake page server, fake device.
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import apc_pages as P  # noqa: E402

CLIP_STOP, ACTIVATOR, SOLO, ARM, STOP_ALL, SCENE1 = 52, 50, 49, 48, 81, 82


def on(ch, note):
    return bytes([0x90 | ch, note, 127])


def off(ch, note):
    return bytes([0x80 | ch, note, 0])


def cc(ch, nr, v):
    return bytes([0xB0 | ch, nr, v])


def unit(i, cells=(1, 2), run=None, waiting=None):
    return {"spur_id": "u%d" % i, "name": "u%d" % i, "zellen": [{"id": "c"} if k + 1 in cells else None for k in range(16)],
            "lauf": {"muster": run, "wartend": {"muster": waiting, "ab_beat": 8} if waiting is not None else None}}


def machine(units=10, **spec):
    spuren = [unit(i + 1, **spec.get("u%d" % (i + 1), {})) for i in range(units)]
    kanal = {str(i + 1): {"fader_db": 0.0, "mute": False} for i in range(units)}
    kanal["master"] = {"fader_db": 0.0, "mute": False}
    return {"typ": "takt16", "spuren": spuren, "kanal": kanal, "lauf": {"muster": None, "wartend": None}}


class Studio:
    """The page server and the APC20 of a test."""

    def __init__(self):
        self.ansicht = "dj"
        self.posts, self.leds = [], {}
        self.stand = {str(n): None for n in range(1, 9)}
        self.stand["3"] = machine()
        self.fokus = None
        self.szenen = [{"name": "_vor_laden", "automatisch": True}, {"name": "break", "automatisch": False},
                       {"name": "drop", "automatisch": False}]
        self.desk = {"open": {p: p in "ABL" for p in "ABCDEFGHL"}, "held": [], "morph": {"a": False, "b": False, "x": 0}}
        self.now = 100.0
        self.kern = [bytes([0x90, 57, 1]), bytes([0x90, 50, 1])]   # the core's DJ lamps
        self.pages = P.ApcPages(lambda *a: None, self.lamp, holen=self.holen, ansicht=lambda: self.ansicht,
                                kern_leds=lambda: self.kern, now=lambda: self.now)

    def lamp(self, m):
        self.leds[(m[0] & 0x0F, m[1])] = m[2]

    def holen(self, pfad, body=None, kopf=None):
        if body is None:
            return {"/controller/desk": self.desk, "/maschine/stand": self.stand,
                    "/controller/fokus": {"fokus": {"spur_id": self.fokus} if self.fokus else None}}[pfad]
        if pfad == "/szene" and body.get("aktion") == "liste":
            return {"ok": True, "szenen": self.szenen}
        self.posts.append((pfad, body))
        return {"ok": True}

    def press(self, *messages):
        taken = [self.pages.vom_apc(m) for m in messages]
        self.run()
        return taken[-1]

    def run(self, seconds=0.0):
        self.now += seconds
        self.pages.schritt()
        self.pages.arbeite()

    def took(self):
        aus, self.posts = self.posts, []
        return aus

    def holds(self):
        """The set the desk was last told to hold, as {(kind, at)}."""
        sent = [b for p, b in self.posts if p == "/controller/desk/hold"]
        self.posts = []
        return {(h["kind"], h["at"]) for h in sent[-1]["holds"]} if sent else None


def desk():
    s = Studio()
    s.press(on(7, CLIP_STOP))
    s.took()
    return s


def machine_page():
    s = Studio()
    s.press(on(6, CLIP_STOP))
    s.run(0.3)
    s.took()
    return s


def test_dj_console_is_untouched_until_he_switches():
    s = Studio()
    for m in (on(0, 53), on(7, 57), cc(0, 7, 90), on(0, ACTIVATOR), on(0, SCENE1), on(0, STOP_ALL), cc(0, 47, 1)):   # clip stop: throws
        assert s.press(m) is False, m
    s.run(2)
    assert s.took() == [] and not any(s.leds.values()), "no request, no lamp"


def test_one_key_switches_there_and_back_and_the_lamps_say_where_he_is():
    s = Studio()
    assert s.press(on(7, CLIP_STOP)) is True and s.press(off(7, CLIP_STOP)) is True
    assert s.pages.mode == "desk" and s.leds[(7, CLIP_STOP)] == 1 and s.leds[(6, CLIP_STOP)] == 0
    assert ("/controller/desk/arm", {}) in s.took(), "the echo and the spring are made ready"
    s.press(on(6, CLIP_STOP))
    assert s.pages.mode == "machine" and s.leds[(6, CLIP_STOP)] == 1 and s.leds[(7, CLIP_STOP)] == 0
    s.press(on(6, CLIP_STOP))
    assert s.pages.mode is None and all(v == 0 for k, v in s.leds.items() if k[1] in (52, 53, 54, 55, 56, 82, 83, 84, 85, 86))
    assert s.leds[(0, 57)] == 1 and s.leds[(0, ACTIVATOR)] == 1, "the lamps of the DJ console come back"


def test_throws_and_drops_hold_as_long_as_the_pads_and_add_up():
    s = desk()
    s.press(on(0, 53))
    assert s.holds() == {("echo", "A")}
    s.press(on(2, 55), on(7, 56), on(1, 54))
    assert s.holds() == {("echo", "A"), ("cut", "C"), ("bass", "H"), ("spring", "B")}
    s.press(off(0, 53))
    assert s.holds() == {("cut", "C"), ("bass", "H"), ("spring", "B")}
    s.press(off(2, 55), off(7, 56), bytes([0x91, 54, 0]))   # a note-on with velocity 0 is a release too
    assert s.holds() == set()


def test_loop_player_buses_and_the_big_drops():
    s = desk()
    s.press(on(0, SCENE1), on(0, SCENE1 + 1), on(0, SCENE1 + 2), on(0, SCENE1 + 3), on(0, SCENE1 + 4))
    assert s.holds() == {("echo", "L"), ("spring", "L"), ("cut", "L"), ("bass", "L"), ("drums", "all")}
    s = desk()
    s.press(on(0, 57), on(3, 57), on(4, 57), on(7, 57), on(0, STOP_ALL), on(4, CLIP_STOP))
    assert s.holds() == {("echo", "bus1"), ("echo", "bus4"), ("spring", "bus1"), ("spring", "bus4"), ("bass", "all"), ("swell", "all")}


def test_a_held_pad_is_reported_again_until_it_is_let_go():
    s = desk()
    s.press(on(0, 53))
    s.holds()
    s.run(0.5)
    assert s.holds() == {("echo", "A")}, "the heartbeat of the server"
    s.press(off(0, 53))
    s.holds()
    s.run(0.5)
    s.run(0.5)
    assert s.holds() is None, "nothing held, nothing said"


def test_switching_away_or_another_view_or_a_gone_device_releases_everything():
    s = desk()
    s.press(on(0, 53))
    s.press(on(7, CLIP_STOP))
    assert s.pages.mode is None and s.holds() == set()
    s = desk()
    s.press(on(0, 53))
    s.ansicht = "produktion"
    s.run()
    assert s.holds() == set()
    assert s.pages.vom_apc(on(0, 53)) is False and s.pages.vom_apc(on(7, CLIP_STOP)) is False, "PRODUCTION has the APC20"
    s.ansicht = "dj"
    assert s.pages.vom_apc(on(0, 53)) is True, "the page he chose is still there"
    s = desk()
    s.press(on(0, 53))
    s.pages.weg()
    s.run()
    assert s.holds() == set()


def test_desk_faders_and_track_buttons_stay_the_dj_console():
    s = desk()
    for m in (cc(0, 7, 90), cc(0, 14, 90), on(0, ACTIVATOR), on(0, SOLO), on(0, ARM)):
        assert s.pages.vom_apc(m) is False, m


def test_desk_lamps_show_the_open_strips_the_held_pads_and_the_morph():
    s = desk()
    s.run(0.3)
    assert [s.leds[(0, n)] for n in (53, 54, 55, 56)] == [5, 1, 3, 3], "echo yellow, spring green, drops red"
    assert [s.leds[(3, n)] for n in (53, 54, 55, 56)] == [0, 0, 0, 0], "a closed fader: nothing to throw"
    assert s.leds[(0, 57)] == 5 and s.leds[(4, 57)] == 1 and s.leds[(0, SCENE1)] == 1
    s.press(on(0, 55))
    assert s.leds[(0, 55)] == 4, "held blinks"
    s.press(off(0, 55))
    assert s.leds[(0, 55)] == 3
    assert s.leds[(2, CLIP_STOP)] == 0
    s.desk["morph"] = {"a": True, "b": False, "x": 0}
    s.run(0.3)
    assert s.leds[(2, CLIP_STOP)] == 1 and s.leds[(3, CLIP_STOP)] == 0


def test_morph_keys_and_the_cue_knob_on_both_pages():
    for page in (desk, machine_page):
        s = page()
        s.press(on(2, CLIP_STOP), off(2, CLIP_STOP), on(3, CLIP_STOP))
        assert [b for p, b in s.took() if p == "/controller/desk/morph"] == [{"store": "a"}, {"store": "b"}]
        s.pages.vom_apc(cc(0, 47, 1))
        s.pages.vom_apc(cc(0, 47, 2))
        s.pages.vom_apc(cc(0, 47, 127))   # one back
        s.run()
        steps = [b["step"] for p, b in s.took() if p == "/controller/desk/morph"]
        assert abs(sum(steps) - 2 / 127) < 1e-9


def test_machine_grid_starts_stops_and_shows_the_patterns_of_the_units():
    s = machine_page()
    s.stand["3"] = machine(u2={"run": 1}, u3={"waiting": 2})
    s.run(0.3)
    assert s.leds[(0, 53)] == 5 and s.leds[(1, 53)] == 1 and s.leds[(2, 54)] == 2 and s.leds[(0, 55)] == 0
    s.press(on(0, 54), on(1, 53), on(0, 55))
    assert s.took() == [("/maschine/start", {"platz": 3, "muster": 2, "spur": 1}), ("/maschine/stopp", {"platz": 3, "spur": 2})], \
        "an empty slot is not pressed"


def test_machine_bottom_row_is_the_whole_machine_and_stop_all_stops_it():
    s = machine_page()
    assert s.leds[(0, 57)] == 5 and s.leds[(2, 57)] == 0
    s.press(on(1, 57), on(5, 57), on(0, STOP_ALL))
    assert s.took() == [("/maschine/start", {"platz": 3, "muster": 2}), ("/maschine/stopp", {"platz": 3})]


def test_machine_scene_keys_load_the_saved_live_scenes():
    s = machine_page()
    assert s.leds[(0, SCENE1)] == 1 and s.leds[(0, SCENE1 + 1)] == 1 and s.leds[(0, SCENE1 + 2)] == 0
    s.press(on(0, SCENE1 + 1), off(0, SCENE1 + 1), on(0, SCENE1 + 3))
    assert s.took() == [("/szene", {"aktion": "laden", "name": "drop"})], "automatic pictures are not on the keys"
    assert s.leds[(0, SCENE1 + 1)] == 2


def test_machine_faders_take_over_softly_and_write_the_unit_levels():
    s = machine_page()
    s.press(cc(0, 7, 20))
    s.run(0.2)
    assert s.took() == [], "the unit stands at 0 dB, the fader far below: nothing jumps"
    s.press(cc(0, 7, 110))          # past 0 dB (position 0.85)
    s.run(0.2)
    got = s.took()
    assert got and got[-1][0] == "/maschine/kanal" and got[-1][1]["platz"] == 3 and got[-1][1]["ziel"] == 1
    assert abs(got[-1][1]["fader_db"] - 0.65) < 0.05, "110 of 127 on the page's taper"
    s.press(cc(0, 7, 0))
    s.run(0.2)
    assert s.took()[-1][1]["fader_db"] == -200.0


def test_machine_mute_banks_and_the_other_track_keys():
    s = machine_page()
    for ch in (0,):
        s.press(on(ch, ACTIVATOR))
    s.press(on(1, ACTIVATOR))
    assert s.took() == [("/maschine/kanal", {"platz": 3, "ziel": 1, "mute": True}), ("/maschine/kanal", {"platz": 3, "ziel": 2, "mute": True})]
    assert s.press(on(0, SOLO)) is True and s.press(on(0, ARM)) is True and s.took() == [], "a column is a unit here, not a place"
    assert s.leds[(0, CLIP_STOP)] == 1 and s.leds[(1, CLIP_STOP)] == 0
    s.press(on(1, CLIP_STOP))
    assert s.leds[(0, CLIP_STOP)] == 0 and s.leds[(1, CLIP_STOP)] == 1
    s.run(0.5)
    s.press(off(0, ACTIVATOR))     # the second press of a toggle key sends the note-off
    assert s.took() == [("/maschine/kanal", {"platz": 3, "ziel": 9, "mute": True})]
    assert s.pages.vom_apc(cc(0, 14, 90)) is False, "the master fader stays the studio master"


def test_machine_in_front_is_the_focused_one():
    s = machine_page()
    s.stand["6"] = machine(units=2)
    s.stand["6"]["spuren"][0]["spur_id"] = "x1"
    s.run(0.3)
    s.press(on(0, STOP_ALL))
    assert s.took() == [("/maschine/stopp", {"platz": 3})], "stays on the one it showed"
    s.fokus = "x1"
    s.run(0.3)
    s.press(on(0, STOP_ALL))
    assert s.took() == [("/maschine/stopp", {"platz": 6})]
    s.stand = {str(n): None for n in range(1, 9)}
    s.run(0.3)
    s.press(on(0, 53), on(0, STOP_ALL), cc(0, 7, 90))
    assert s.took() == [] and s.leds[(0, 53)] == 0, "no machine: dark, and nothing reaches a place fader"


def hidden_by(s, view):
    """What the pages send to the lamps when the main window shows `view`."""
    sent = []
    s.pages.led = sent.append
    s.ansicht = view
    s.run()
    return sent


def test_production_draws_its_own_lamps_a_page_that_hides_puts_none_out():
    assert hidden_by(machine_page(), "produktion") == []


def test_the_loop_player_keeps_its_grid_only_clip_stop_and_the_track_keys_go_out():
    s = machine_page()
    keys = {m[1] for m in hidden_by(s, "studio")}
    assert keys and keys <= {CLIP_STOP, ARM, SOLO, ACTIVATOR}
    assert not any(m[1] == CLIP_STOP and m[2] for m in hidden_by(s, "studio")), "the loop player has clip stop dark"


def test_a_view_that_hides_the_machine_page_hands_the_faders_back_once():
    s = machine_page()
    s.press(cc(0, 7, 20))
    s.took()
    s.ansicht = "produktion"
    s.run()
    s.run(1.0)
    assert [(p, b) for p, b in s.took() if p == "/controller/stellung"] == [
        ("/controller/stellung", {"stellungen": [{"pfad": "deck/1/fader", "wert": round(20 / 127, 4)}]})]


def test_after_another_view_a_unit_fader_has_to_be_met_again():
    s = machine_page()
    s.press(cc(0, 7, round(P.pos_von_db(0.0))), cc(0, 7, 60))
    s.run(0.3)
    assert any(p == "/maschine/kanal" for p, _ in s.took()), "met and written"
    s.ansicht = "studio"
    s.run()
    s.ansicht = "dj"
    s.run(0.3)
    s.took()
    s.press(cc(0, 7, 20))                        # moved meanwhile: it must not jump the unit
    assert not any(p == "/maschine/kanal" for p, _ in s.took())


def test_leaving_the_machine_page_tells_the_core_where_the_faders_stand():
    s = machine_page()
    s.press(cc(0, 7, 20), cc(4, 7, 100))
    s.took()
    s.press(on(6, CLIP_STOP))
    assert s.took() == [("/controller/stellung", {"stellungen": [{"pfad": "deck/1/fader", "wert": round(20 / 127, 4)},
                                                                   {"pfad": "place/5/fader", "wert": round(100 / 127, 4)}]})]


def test_core_lamps_wait_while_a_page_owns_the_keys():
    s = desk()
    assert s.pages.haelt_zurueck(on(0, 57)) and s.pages.haelt_zurueck(on(0, 53))
    assert not s.pages.haelt_zurueck(on(0, ACTIVATOR)), "the desk keeps the DJ track keys"
    s.press(on(6, CLIP_STOP))
    assert s.pages.haelt_zurueck(on(0, ACTIVATOR)) and s.pages.haelt_zurueck(on(0, SOLO))
    s.press(on(6, CLIP_STOP))
    assert not s.pages.haelt_zurueck(on(0, 57))


def test_a_tap_shorter_than_a_request_still_arrives_as_press_and_release():
    s = desk()
    s.pages.vom_apc(on(0, 53))
    s.pages.vom_apc(off(0, 53))
    s.pages.arbeite()
    assert [b["holds"] for p, b in s.took() if p == "/controller/desk/hold"] == [[{"kind": "echo", "at": "A"}], []]


def test_a_server_that_is_away_loses_nothing_but_the_picture():
    s = desk()

    def weg(*a, **k):
        raise OSError("refused")

    s.pages.holen = weg
    s.press(on(0, 53), off(0, 53))
    s.run(1.0)
    assert s.pages.mode == "desk"


# -- the bridge: a key that went down on the DJ console gets its release there, whatever took the APC20 meanwhile -------------------------

def bridge(studio):
    """pult_bruecke with no thread and no device: what reaches the kern."""
    import pult_bridge as pult_bruecke
    b = pult_bruecke.Bruecke.__new__(pult_bruecke.Bruecke)
    b.apc = type("A", (), {"an": lambda s: studio.ansicht == "produktion", "vom_apc": lambda s, d: True})()
    b.apc_session = type("S", (), {"vom_apc": lambda s, d: False})()
    b.apc_record = type("R", (), {"vom_apc": lambda s, d: False})()
    b.apc_pages, b.apc_konsole = studio.pages, set()
    b.kern = []
    b.senden = b.kern.append
    return b


def test_a_cue_pad_held_while_the_desk_page_comes_is_released_on_the_console():
    s = Studio()
    b = bridge(s)
    cue = 54
    b.vom_apc20(on(0, cue))
    b.vom_apc20(on(7, CLIP_STOP))       # the DESK page, CUE still held
    b.vom_apc20(off(0, cue))
    assert b.kern == [on(0, cue), off(0, cue)]
    s.run()
    assert not s.holds()                # the desk never saw the pad
    b.vom_apc20(on(0, cue))             # the same pad on the desk is the desk's, press and release
    b.vom_apc20(off(0, cue))
    assert b.kern == [on(0, cue), off(0, cue)]


def test_a_cue_pad_held_while_the_window_shows_production_is_released_on_the_console():
    s = Studio()
    b = bridge(s)
    b.vom_apc20(on(1, 54))
    s.ansicht = "produktion"
    b.vom_apc20(on(1, 54)[:2] + bytes([0]))   # a release as note on with velocity 0
    assert b.kern == [on(1, 54), bytes([0x91, 54, 0])]


def test_a_cue_pad_held_while_the_apc20_is_unplugged_is_released():
    s = Studio()
    b = bridge(s)
    b.vom_apc20(on(0, 54))
    b.konsole_los()
    assert b.kern == [on(0, 54), off(0, 54)]
    b.konsole_los()
    assert len(b.kern) == 2
