# The CUE lights of the S8 mixer and the APC20 follow the pre-listen switches. No device, no network.
import sys
import threading
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import cue_licht as C  # noqa: E402
import konsole  # noqa: E402
import pult_bridge as pult_bruecke  # noqa: E402


@pytest.mark.parametrize("regler,maske", [({}, 0), ({"deck/1/pfl": 1}, 1), ({"deck/2/pfl": 1}, 2), ({"pad/1/pfl": 1}, 4), ({"pad/2/pfl": 1}, 8),
                                          ({"pad/1/pfl": 0, "place/5/pfl": 1, "deck/1/fader": -3}, 0), ({"deck/1/pfl": 1, "pad/2/pfl": 1}, 9)])
def test_one_bit_per_s8_channel(regler, maske):
    assert C.s8_maske(regler) == maske
    d = C.s8_daten(maske)
    assert (len(d), d[0], d[1], sum(d[2:])) == (32, 0x26, maske, 0)


def test_every_apc_column_lights_its_own_place():
    assert len(konsole.PLACE_STRIPS) == 8
    for i, strip in enumerate(konsole.PLACE_STRIPS):
        an = [m for m in C.apc_nachrichten({f"{strip}/pfl": 1}) if m[2]]
        assert an == [bytes([0x90 | i, 49, 127])]


@pytest.fixture
def bruecke():
    b = pult_bruecke.Bruecke.__new__(pult_bruecke.Bruecke)
    b.stop = threading.Event()
    b.stand = {"lage": {"regler": {}}, "zeit": time.monotonic()}
    return b


def lauf(b, ziel, *args, bis):
    f = threading.Thread(target=ziel, args=args, daemon=True)
    f.start()
    ende = time.time() + 3
    while time.time() < ende and not bis():
        b.stand["zeit"] = time.monotonic()
        time.sleep(0.005)
    assert bis()
    return f


def test_the_s8_gets_a_report_per_change_only(bruecke):
    gesendet, ende = [], threading.Event()

    class T:
        def set_feature(self, rid, d):
            gesendet.append((rid, d[0], d[1]))
    lauf(bruecke, bruecke.s8_cue, T(), ende, 200.0, bis=lambda: gesendet)
    bruecke.stand["lage"] = {"regler": {"pad/1/pfl": 1}}
    lauf(bruecke, lambda: None, bis=lambda: len(gesendet) == 2)
    time.sleep(0.05)
    ende.set()
    assert gesendet == [(0xF4, 0x26, 0), (0xF4, 0x26, 4)]


def test_a_refused_light_does_not_harm_the_desk(bruecke, monkeypatch):
    meldungen = []
    monkeypatch.setattr(pult_bruecke, "log", lambda *a: meldungen.append(a))

    class T:
        def set_feature(self, rid, d):
            raise OSError(32, "Broken pipe")
    f = lauf(bruecke, bruecke.s8_cue, T(), threading.Event(), 200.0, bis=lambda: meldungen)
    f.join(1)
    assert not f.is_alive() and len(meldungen) == 1


def test_the_apc_lights_are_sent_on_change(bruecke):
    aus = []
    bruecke.led_vom_kern = aus.append
    lauf(bruecke, bruecke.apc_cue, 200.0, 60.0, bis=lambda: len(aus) == 8)
    bruecke.stand["lage"] = {"regler": {"deck/2/pfl": 1}}
    lauf(bruecke, lambda: None, bis=lambda: len(aus) == 16)
    bruecke.stop.set()
    assert [m for m in aus if m[2]] == [bytes([0x91, 49, 127])]
