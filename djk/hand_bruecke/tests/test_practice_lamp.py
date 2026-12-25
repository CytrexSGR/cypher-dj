# The lamp of the practice key (APC20 bottom scene key, channel 1 note 86): green, red or yellow while the practice room runs, off otherwise.
# Fake page server and fake device.
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import practice_lamp as P  # noqa: E402


def neu(lage):
    leds = []

    def holen(pfad, body=None, kopf=None):
        if isinstance(lage[0], Exception):
            raise lage[0]
        return lage[0]

    return P.PracticeLamp(leds.append, holen=holen), leds


def lauf(lampe, an=True):
    lampe.hole()
    lampe.zeige(an)


def test_nothing_is_sent_while_practice_never_ran():
    p, leds = neu([{"active": False, "lamp": "off"}])
    lauf(p)
    lauf(p)
    assert leds == []


def test_colours_and_off_again():
    lage = [{"lamp": "yellow"}]
    p, leds = neu(lage)
    lauf(p)
    lauf(p)
    for lamp in ("green", "red", "off"):
        lage[0] = {"lamp": lamp}
        lauf(p)
    assert leds == [bytes([0x90, 86, v]) for v in (5, 1, 3, 0)]


def test_another_view_owns_the_key_and_it_is_sent_again_afterwards():
    p, leds = neu([{"lamp": "green"}])
    lauf(p)
    lauf(p, an=False)
    lauf(p)
    assert leds == [bytes([0x90, 86, 1])] * 2


def test_the_key_is_ours_only_while_no_other_view_or_page_owns_it():
    class Views:
        def __init__(self, dj=False, page=False, held=False):
            self.dj, self.page, self.held = dj, page, held

        def an(self):
            return self.dj

        def aktiv(self):
            return self.page

        def haelt_zurueck(self, data):
            assert data[1] == P.NOTE
            return self.held

    free = Views()
    assert P.ours(free, free, free) is True
    assert P.ours(free, None, free) is True
    assert P.ours(Views(dj=True), free, free) is False      # PRODUCTION drives the keys
    assert P.ours(free, Views(page=True), free) is False    # DESK or MACHINE page: scene key 5 is theirs
    assert P.ours(free, free, Views(held=True)) is False    # SESSION: scene launch 5


def test_a_server_that_does_not_answer_puts_the_lamp_out():
    lage = [{"lamp": "green"}]
    p, leds = neu(lage)
    lauf(p)
    lage[0] = OSError("down")
    lauf(p)
    lauf(p)
    assert leds == [bytes([0x90, 86, 1]), bytes([0x90, 86, 0])]


def test_it_asks_often_only_while_practice_runs():
    waits = []

    class Stop:
        def is_set(self):
            return len(waits) >= 3

        def wait(self, s):
            waits.append(s)
            lage[0] = {"active": len(waits) == 1, "lamp": "off"}

    lage = [{"active": False, "lamp": "off"}]
    p, leds = neu(lage)
    p._lauf(Stop(), lambda: True)
    assert waits == [P.IDLE_S, P.POLL_S, P.IDLE_S] and leds == []
