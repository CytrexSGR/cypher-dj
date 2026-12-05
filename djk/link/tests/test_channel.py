"""The bridge program on its channels, run with the stand-in session (never the real Link session).

A fake core socket and a fake page socket talk to `cypherdj-link --sitzung attrappe` over loopback.
"""
import os
import re
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

import pytest

DJK = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(DJK / "testbench"))
from osc import kodiere, lies  # noqa: E402

BRUECKE = os.environ.get("BRUECKE", "")
VERTRAG = int(re.search(r"vertrag = (\d+);", (DJK / "contract" / "osc_addresses.h").read_text()).group(1))


def freier_port():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


def udp():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.bind(("127.0.0.1", 0))
    return s


class Aufbau:
    def __init__(self):
        self.kern = udp()
        self.seite = udp()
        self.port = freier_port()
        self.ziel = ("127.0.0.1", self.port)
        self.proc = subprocess.Popen(
            [BRUECKE, "--sitzung", "attrappe", "--kern-port", str(self.kern.getsockname()[1]),
             "--port", str(self.port), "--ausgang-us", "5000"],
            stderr=subprocess.PIPE)
        # The bridge is up once its first hello is queued (peek: the hello stays for the cases that read it).
        self.kern.settimeout(3.0)
        self.kern.recv(2048, socket.MSG_PEEK)

    def vom_kern(self, bis_s):
        """Every message the fake core receives until the deadline."""
        aus = []
        ende = time.monotonic() + bis_s
        while True:
            rest = ende - time.monotonic()
            if rest <= 0:
                return aus
            self.kern.settimeout(rest)
            try:
                p, _ = self.kern.recvfrom(2048)
            except socket.timeout:
                return aus
            aus.append((time.monotonic(),) + lies(p))

    def frage(self, nr):
        self.seite.sendto(kodiere("/link/frage", "i", nr), self.ziel)
        self.seite.settimeout(1.0)
        p, _ = self.seite.recvfrom(2048)
        return lies(p)

    def ende(self):
        self.proc.send_signal(signal.SIGTERM)
        self.proc.wait(timeout=3)
        return self.proc.returncode


@pytest.fixture
def aufbau():
    assert BRUECKE, "BRUECKE is not set"
    a = Aufbau()
    yield a
    if a.proc.poll() is None:
        a.proc.kill()
        a.proc.wait()
    a.kern.close()
    a.seite.close()


def test_a_hello_and_repeat(aufbau):
    t_start = time.monotonic()
    msgs = aufbau.vom_kern(2.9)
    hallos = [m for m in msgs if m[1] == "/k/hallo"]
    assert len(hallos) >= 2
    assert hallos[0][0] - t_start < 1.5
    adr, typen, werte = hallos[0][1:]
    assert typen == "sii" and werte == ["link", aufbau.port, VERTRAG]
    assert 0.8 < hallos[1][0] - hallos[0][0] < 1.2
    assert aufbau.ende() == 0


def test_b_frage_idle(aufbau):
    adr, typen, w = aufbau.frage(7)
    assert adr == "/link/stand" and typen == "iiiiddi"
    assert w[0] == 7 and w[1] == 0 and w[2] == 0 and w[3] == 0 and w[6] == 5000
    aufbau.ende()


def test_c_follows_core_clock(aufbau):
    aufbau.seite.sendto(kodiere("/link/an", "i", 1), aufbau.ziel)
    aufbau.seite.settimeout(1.0)
    adr, typen, w = lies(aufbau.seite.recvfrom(2048)[0])
    assert adr == "/link/stand" and w[0] == 0 and w[1] == 1
    aufbau.kern.sendto(kodiere("/zustand/rec", "iiihdiii", 0, 0, 0, 0, 0.0, 480, 4, 0), aufbau.ziel)
    t0 = time.monotonic()
    n = 0
    while time.monotonic() - t0 < 1.0:
        mono = time.monotonic_ns()
        beat = (n * 256 / 48000.0) * 2.0
        aufbau.kern.sendto(kodiere("/uhr", "hhddd", n * 256, mono, beat, 120.0, 0.0), aufbau.ziel)
        n += 1
        time.sleep(0.00533)
    adr, typen, w = aufbau.frage(3)
    assert w[0] == 3 and w[1] == 1 and w[3] == 1 and w[6] == 15000
    aufbau.ende()


def test_d_nothing_but_hello_reaches_the_core(aufbau):
    aufbau.seite.sendto(kodiere("/link/an", "i", 1), aufbau.ziel)
    t0 = time.monotonic()
    n = 0
    while time.monotonic() - t0 < 0.5:
        aufbau.kern.sendto(kodiere("/uhr", "hhddd", n * 256, time.monotonic_ns(), n * 0.01, 120.0, 0.0), aufbau.ziel)
        n += 1
        time.sleep(0.00533)
    aufbau.ende()
    msgs = aufbau.vom_kern(0.3)
    adressen = [m[1] for m in msgs]
    assert set(adressen) <= {"/k/hallo", "/k/tschuess"}, adressen
    assert adressen.count("/k/tschuess") == 1
    tschuess = [m for m in msgs if m[1] == "/k/tschuess"][0]
    assert tschuess[3] == ["link"]
    assert adressen[-1] == "/k/tschuess"


def test_e_garbage_is_ignored(aufbau):
    for p in (b"", b"\x00", b"garbage!", b"/link/an\0\0\0\0", kodiere("/link/an", "s", "x"),
              kodiere("/unbekannt", "i", 1), kodiere("/uhr", "i", 1), kodiere("/link/frage", "d", 1.0),
              b"#bundle\0" + b"\0" * 8, b"\xff" * 1400):
        aufbau.seite.sendto(p, aufbau.ziel)
    adr, typen, w = aufbau.frage(9)
    assert w[0] == 9 and w[1] == 0 and w[3] == 0
    assert aufbau.proc.poll() is None
    aufbau.ende()


def test_f_off(aufbau):
    aufbau.seite.sendto(kodiere("/link/an", "i", 1), aufbau.ziel)
    aufbau.seite.settimeout(1.0)
    assert lies(aufbau.seite.recvfrom(2048)[0])[2][1] == 1
    aufbau.seite.sendto(kodiere("/link/an", "i", 0), aufbau.ziel)
    adr, typen, w = lies(aufbau.seite.recvfrom(2048)[0])
    assert adr == "/link/stand" and w[1] == 0
    aufbau.ende()
