# What the bridge tells the page server about the two S8 screens (s8_window_follow.py): a press goes out with its side, the state repeats while the S8 is
# there, and an S8 that is gone is told once. Fake reports, no device, no network.
import konsole
import s8_window_follow
from s8_fake import Geraet

E = konsole.PLACE_LETTERS.index("E") + 1


class Melder(s8_window_follow.ViewReporter):
    def __init__(self, sides, views):
        self.sent = []
        super().__init__(lambda *a: None, sides, views, send=self.sent.append, start=False)

    def work(self):
        while self.step(0):
            pass
        return self.sent


def geraet():
    g = Geraet()
    g.b.view_report = Melder(g.b.sicht, g.b.stand["ansicht"])
    g.b.view_report.claimed(True)
    g.b.view_report.work().clear()
    g.tasten()
    return g


def press(g, name):
    g.tasten(name)
    g.tasten()
    sent = g.b.view_report.work()
    got = list(sent)
    sent.clear()
    return got


def side(place, view="place"):
    return {"place": place, "view": view}


def test_a_key_around_the_screen_reports_the_place_and_the_side_pressed():
    g = geraet()
    assert press(g, "left_screen_right_1") == [{"left": side(E), "right": side(2), "pressed": "left"}]
    assert press(g, "right_screen_left_3")[0] == {"left": side(E), "right": side(3), "pressed": "right"}


def test_the_same_key_again_is_reported_again():
    g = geraet()
    press(g, "left_screen_right_1")
    assert press(g, "left_screen_right_1")[0]["pressed"] == "left"


def test_deck_shows_the_loop_player_hotcue_goes_back_to_the_deck():
    g = geraet()
    press(g, "left_screen_right_1")
    assert press(g, "left_deck")[0]["left"] == side(E, "loops")
    assert press(g, "left_hotcue")[0] == {"left": side(1), "right": side(2), "pressed": "left"}
    assert press(g, "left_hotcue") == [], "nothing changed on the screen: nothing to follow"
    assert press(g, "left_sync") == []


def test_the_state_repeats_without_a_press_and_an_s8_that_is_gone_is_told_once():
    g = geraet()
    m = g.b.view_report
    assert m.step(0, repeat=True) and m.sent.pop() == {"left": side(1), "right": side(2)}
    m.claimed(False)
    assert m.work() == [{"left": None, "right": None}]
    m.sent.clear()
    assert not m.step(0, repeat=True) and m.sent == [], "nothing to repeat without an S8"


def test_a_page_server_that_is_down_is_only_logged():
    lines = []

    def send(body):
        raise OSError("refused")
    m = s8_window_follow.ViewReporter(lambda *a: lines.append(a), {1: Geraet().b.sicht[1], 2: Geraet().b.sicht[2]}, {1: "deck", 2: "deck"},
                             send=send, start=False)
    m.claimed(True)
    m.claimed(True)
    while m.step(0):
        pass
    assert len(lines) == 1
