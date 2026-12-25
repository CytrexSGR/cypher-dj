# The held throw keys of the S8, the APC20, the Maschine MK2 and the Launchkey: while a key is down its place is in the dub echo (or
# the spring), the release lets the tail ring on. Fake devices and page server, nothing on the network.
import sys
import threading
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import shared as ge  # noqa: E402
import launchkey as lk  # noqa: E402
import mk2_box as B  # noqa: E402
import throw_keys  # noqa: E402
from nidrv import Event  # noqa: E402
from s8_fake import Geraet  # noqa: E402
from test_apc_pages import CLIP_STOP, Studio, off, on  # noqa: E402
from test_mk2_box import FakeNetz, eintrag  # noqa: E402

HOLD = "/controller/desk/hold"
SESSION = {"container": [{"typ": t} for t in ("track", "track", "track", "track", "seq", "maschine", "stems", "leer")]}
APC_SHIFT = 98


class Page:
    """The page server of a test: what each hand was last told to hold."""

    def __init__(self):
        self.calls, self.now = [], 50.0

    def __call__(self, pfad, body=None, kopf=None):
        self.calls.append((pfad, body))
        return {"ok": True}

    def sets(self):
        out, self.calls = [{(h["kind"], h["at"]) for h in b["holds"]} for p, b in self.calls if p == HOLD], []
        return out


def keys(hand, page):
    return throw_keys.ThrowKeys(hand, lambda *a: None, holen=page, now=lambda: page.now)


# -- the shared sender -----------------------------------------------------------------------------------------------------------------

def test_a_tap_arrives_as_press_and_release_and_a_held_set_is_reported_again():
    page = Page()
    k = keys("s8", page)
    k.down("a", "echo", "A")
    k.up("a")
    k.work()
    assert page.sets() == [{("echo", "A")}, set()]
    k.down("a", "echo", "A")
    k.down("b", "echo", "B")
    k.work()
    assert page.sets()[-1] == {("echo", "A"), ("echo", "B")}, "several at once"
    page.now += 0.1
    k.work()
    assert page.sets() == []
    page.now += throw_keys.BEAT_S
    k.work()
    assert page.sets() == [{("echo", "A"), ("echo", "B")}], "the heartbeat: a silent hand is let go after 2 s"
    k.drop()
    k.work()
    assert page.sets() == [set()]
    page.now += 5
    k.work()
    k.up("a")
    k.drop()
    k.work()
    assert page.sets() == [], "nothing held: nothing is said"


def test_two_keys_on_one_place_hold_it_until_both_are_up():
    page = Page()
    k = keys("s8", page)
    k.down("a", "echo", "A")
    k.down("b", "echo", "A")
    k.up("a")
    k.work()
    assert page.sets()[-1] == {("echo", "A")}
    k.up("b")
    k.work()
    assert page.sets() == [set()]


def test_a_dead_page_server_does_not_stop_the_keys():
    def down(*a, **k):
        raise OSError("refused")

    said = []
    k = throw_keys.ThrowKeys("s8", lambda *a: said.append(a), holen=down)
    k.down("a", "echo", "A")
    k.work()
    k.up("a")
    k.work()
    assert len(said) == 1


# -- S8 --------------------------------------------------------------------------------------------------------------------------------

def s8():
    g, page = Geraet(), Page()
    g.b.stand["session"] = SESSION
    g.b.throws = keys("s8", page)
    g.tasten()
    return g, page


def held(g, page, *names):
    g.tasten(*names)
    g.b.throws.work()
    return page.sets()


def test_the_fourth_fx_key_of_a_side_holds_the_shown_place_in_the_echo():
    g, page = s8()
    assert held(g, page, "left_fx_4") == [{("echo", "A")}]
    assert held(g, page) == [set()]
    g.druecke("right_screen_right_2")                          # show place F on the right
    assert held(g, page, "right_fx_4") == [{("echo", "F")}]
    assert held(g, page, "right_fx_4", "left_fx_4") == [{("echo", "A"), ("echo", "F")}]
    assert held(g, page, "left_fx_4") == [{("echo", "A")}]
    assert held(g, page) == [set()]
    assert g.midi == [], "no note goes to the core"


def test_shift_throws_into_the_spring_and_the_release_counts_whatever_shift_says_then():
    g, page = s8()
    held(g, page, "left_shift")
    assert held(g, page, "left_shift", "left_fx_4") == [{("spring", "A")}]
    assert held(g, page, "left_fx_4") == []
    assert held(g, page) == [set()]


def test_in_the_loop_player_the_fourth_key_stays_the_layer_key():
    g, page = s8()
    g.druecke("left_deck")
    assert held(g, page, "left_fx_4") == []
    assert g.b.loops[1].schicht == throw_keys_layer(3)
    assert held(g, page) == []


def throw_keys_layer(n):
    import s8_loopdeck
    return s8_loopdeck.SCHICHTEN[n]


def test_the_key_lets_go_although_the_screen_moved_on_while_it_was_held():
    g, page = s8()
    assert held(g, page, "left_fx_4") == [{("echo", "A")}]
    held(g, page, "left_fx_4", "left_deck")
    assert held(g, page, "left_deck") == [set()]


@pytest.mark.parametrize("letter", "abcd")
def test_the_filter_key_of_a_mixer_channel_holds_that_channel(letter):
    g, page = s8()
    place = letter.upper()
    assert held(g, page, f"mixer_filter_on_{letter}") == [{("echo", place)}]
    assert held(g, page) == [set()]
    held(g, page, "left_shift")
    assert held(g, page, "left_shift", f"mixer_filter_on_{letter}") == [{("spring", place)}]
    assert not [m for m in g.midi if m[1] == 2], "the dead key sends nothing to the core any more"


def test_a_key_already_down_when_the_s8_is_claimed_throws_nothing():
    g, page = Geraet(), Page()
    g.b.throws = keys("s8", page)
    g.tasten("left_fx_4", "mixer_filter_on_a")
    g.b.throws.work()
    assert page.sets() == []


def test_an_unplugged_s8_lets_go():
    g, page = s8()
    held(g, page, "left_fx_4", "mixer_filter_on_c")
    g.b.release_all()
    assert page.sets() == [set()]


def test_the_fourth_fx_key_is_dim_and_bright_while_held():
    import s8_lights
    g, page = s8()
    assert s8_lights.throw_level(g.b, 1) is False
    held(g, page, "left_fx_4")
    assert s8_lights.throw_level(g.b, 1) is True and s8_lights.throw_level(g.b, 2) is False


# -- APC20, DJ console -----------------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("ch, place", list(enumerate("ABCDEF")))
def test_clip_stop_of_a_console_column_holds_that_place_in_the_echo(ch, place):
    s = Studio()
    assert s.press(on(ch, CLIP_STOP)) is True
    assert s.holds() == {("echo", place)} and s.leds[(ch, CLIP_STOP)] == 1
    s.run(1.0)
    assert s.holds() == {("echo", place)}, "held over the polls of the DJ console"
    assert s.press(off(ch, CLIP_STOP)) is True
    assert s.holds() == set() and s.leds[(ch, CLIP_STOP)] == 0


def test_apc_shift_throws_into_the_spring_and_still_goes_the_console_way():
    s = Studio()
    assert s.press(on(0, APC_SHIFT)) is False
    s.press(on(1, CLIP_STOP), on(2, CLIP_STOP))
    assert s.holds() == {("spring", "B"), ("spring", "C")}
    assert s.press(off(0, APC_SHIFT)) is False
    s.press(off(1, CLIP_STOP), off(2, CLIP_STOP))
    assert s.holds() == set()


def test_the_console_throw_lets_go_on_unplug_page_change_and_another_view():
    for go in (lambda s: s.pages.weg(), lambda s: s.press(on(7, CLIP_STOP)), lambda s: setattr(s, "ansicht", "studio"),
               lambda s: setattr(s, "ansicht", "produktion")):
        s = Studio()
        s.press(on(0, CLIP_STOP))
        s.took()
        go(s)
        s.run(0.1)
        assert s.holds() == set()
        s.run(1.0)
        assert s.holds() is None


def test_in_session_and_on_the_pages_clip_stop_keeps_its_old_job():
    s = Studio()
    s.ansicht = "studio"
    assert s.press(on(0, CLIP_STOP)) is False, "SESSION stops the column"
    s = Studio()
    s.press(on(6, CLIP_STOP))                                    # MACHINE: clip stop 1 is units 1..8
    s.took()
    s.press(on(0, CLIP_STOP))
    assert s.holds() is None


# -- Maschine MK2 ----------------------------------------------------------------------------------------------------------------------

def box(page):
    b = B.Box(FakeNetz({"3": eintrag()}), lambda *a: None, sender=lambda f: f())
    b.throws = keys("mk2", page)
    b._sicht()
    return b


def button(name, value):
    return Event("button", name=name, value=value)


def sets(b, page):
    b.throws.work()
    return page.sets()


def test_scene_held_throws_the_machine_the_box_is_on():
    page = Page()
    b = box(page)
    dim = b.knopf_leds()["scene"]
    assert b.taste(button("scene", 1)) is True
    assert sets(b, page) == [{("echo", "C")}] and b.knopf_leds()["scene"] > dim > 0
    assert b.taste(button("scene", 0)) is True
    assert sets(b, page) == [set()] and b.knopf_leds()["scene"] == dim


def test_shift_and_scene_is_the_spring_also_in_desk_mode():
    page = Page()
    b = box(page)
    b.taste(button("shift", 1))
    b.taste(button("scene", 1))
    assert sets(b, page) == [{("spring", "C")}]
    b.taste(button("scene", 0))
    b.taste(button("shift", 0))
    b.taste(button("control", 1))                                # desk mode: SHIFT belongs to the desk, the throw still hears it
    b.taste(button("shift", 1))
    b.taste(button("scene", 1))
    assert sets(b, page)[-1] == {("spring", "C")}


def test_an_unplugged_mk2_lets_go_and_without_a_machine_the_key_is_dark():
    page = Page()
    b = box(page)
    b.taste(button("scene", 1))
    b.schliessen()
    assert page.sets()[-1] == set()
    b = B.Box(FakeNetz({}), lambda *a: None, sender=lambda f: f())
    b.throws = keys("mk2", page)
    b._sicht()
    assert b.taste(button("scene", 1)) is True and sets(b, page) == [] and b.knopf_leds()["scene"] == 0


# -- Launchkey: the two buttons right of the pads, while a machine is in front (DAW mode) ----------------------------------------------

def launchkey_hand(page, v):
    h = lk.Hand(lambda p, k: None, lambda *a: None, ge.Geteilt(), keys("launchkey", page))
    h.setze_vorn(v)
    return h


def lk_button(cc, down):
    return bytes([0xB0, cc, 127 if down else 0])


def test_launchkey_buttons_throw_the_machine_in_front_echo_and_spring_together():
    page = Page()
    h = launchkey_hand(page, {"typ": "rawline", "platz": 2, "nr": 1})
    h.daw(lk_button(104, True))
    h.daw(lk_button(105, True))
    h.throws.work()
    assert page.sets()[-1] == {("echo", "B"), ("spring", "B")}
    h.setze_vorn(None)                                           # the machine left the front: the release still counts
    h.daw(lk_button(104, False))
    h.daw(lk_button(105, False))
    h.throws.work()
    assert page.sets()[-1] == set()
    h.daw(lk_button(104, True))                                  # nothing in front: nothing to throw
    h.throws.work()
    assert page.sets() == []


class Unit:
    """A Launchkey that holds its echo button and then changes as the test says."""

    def __init__(self, stop, event):
        self.stop, self.event, self.n = stop, event, 0

    def da(self):
        return None if self.event == "pulled" and self.n >= 3 else "kept"

    def senden(self, d):
        pass

    def lesen(self):
        self.n += 1
        if self.n >= (6 if self.event != "pulled" else 99):
            self.stop.set()
        return [("daw", lk_button(104, True))] if self.n == 2 else []

    def schliessen(self):
        pass


@pytest.mark.parametrize("event", ["pulled", "machine left", "bridge stopped"])
def test_a_held_launchkey_throw_lets_go(event):
    page = Page()
    stop = threading.Event()
    unit = Unit(stop, event)
    rounds = [0]

    def vorn():
        rounds[0] += 1
        return {"typ": "loopdeck" if event == "machine left" and unit.n >= 3 else "rawline", "platz": 3, "nr": 1}

    def wait(_t):
        rounds[0] += 1
        if rounds[0] > 40:
            stop.set()
        return stop.is_set()

    stop.wait = wait
    t = [0.0]

    def clock():
        t[0] += 0.3
        return t[0]

    sender = keys("launchkey", page)
    sender.start = lambda s: None                                # the test sends itself, below
    lk.lauf(stop, lambda *a: None, geraet=unit, vorn=vorn, lernen=lambda: {}, post=lambda p, k: None, melde=lambda x: None,
            geteilt=ge.Geteilt(), uhr=clock, tick=0, throws=sender)
    sender.work()
    assert page.sets() == [{("echo", "C")}, set()]
    assert sender.held == {}
