# A message longer than ALSA's encoder buffer must go out whole. The lamps of the Launchpad go out as SysEx of up to 24 LEDs (128 bytes); with a 64-byte buffer
# and one encode call only the first 64 bytes left, the unit dropped the cut message and the grid stayed dark (seen with a camera on 2026-12-23).
# The encoder is the real libasound (it needs no device); the output is replaced by a recorder.
import ctypes
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import alsa_seq  # noqa: E402
import launchpad  # noqa: E402

SYSEX = 130
ROT = (127, 0, 0)


class Aufnahme:
    """libasound with a recorded output: every event as (type, bytes)."""

    def __init__(self):
        self.lib, self.gesendet = alsa_seq._lib, []

    def __getattr__(self, name):
        return getattr(self.lib, name)

    def snd_seq_event_output_direct(self, _h, ev):
        art = ctypes.c_ubyte.from_address(ev).value
        if art == SYSEX:   # variable length data: length and pointer in the packed union at offset 16
            n = ctypes.c_uint32.from_address(ev + 16).value
            self.gesendet.append((art, ctypes.string_at(ctypes.c_void_p.from_address(ev + 20).value, n)))
        else:
            self.gesendet.append((art, b""))
        return 0


@pytest.fixture
def client(monkeypatch):
    a = Aufnahme()
    monkeypatch.setattr(alsa_seq, "_lib", a)
    c = alsa_seq.Client.__new__(alsa_seq.Client)
    c.h = None
    c._puffer()
    return c, a


@pytest.mark.parametrize("anzahl", [1, 11, 12, 24, 81])
def test_a_lamp_message_of_any_length_goes_out_whole(client, anzahl):
    c, a = client
    m = launchpad.led_sysex([(i, ROT) for i in range(anzahl)])
    assert c.send(0, m) is True
    assert b"".join(d for _, d in a.gesendet) == m
    assert {t for t, _ in a.gesendet} == {SYSEX}


def test_a_message_longer_than_the_buffer_goes_out_in_pieces(client):
    c, a = client
    m = bytes([0xF0]) + bytes(k & 0x7F for k in range(3 * alsa_seq.PUFFER)) + bytes([0xF7])
    assert c.send(0, m) is True
    assert len(a.gesendet) > 1 and b"".join(d for _, d in a.gesendet) == m


def test_after_a_long_message_a_short_one_is_its_own(client):
    c, a = client
    c.send(0, launchpad.led_sysex([(i, ROT) for i in range(24)]))
    a.gesendet.clear()
    assert c.send(0, launchpad.programmer_modus(True)) is True
    assert a.gesendet == [(SYSEX, launchpad.programmer_modus(True))]
    a.gesendet.clear()
    assert c.send(0, bytes([0x90, 53, 5])) is True and len(a.gesendet) == 1


def test_an_incomplete_message_is_no_success(client):
    c, a = client
    assert c.send(0, bytes([0x90, 53])) is False and a.gesendet == []
