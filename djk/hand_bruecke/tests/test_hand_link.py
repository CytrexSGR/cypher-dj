# The bridge links its own "hand" port to the kern. PipeWire 1.6 and 1.0 (Ubuntu 24.04) name that port differently, so both names are tried.
# pw-link is a stand-in that knows one set of port names, the ALSA client is never opened.
# The way out: PipeWire 1.6.2 crashes when a MIDI client goes while it is cabled and something is cabled again later (measured 2026-12-24 on Ubuntu 26.04: every
# second start of the studio), so the bridge takes its cables off before it leaves.
import signal
import subprocess
import sys
import threading
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import hand_link  # noqa: E402
import pult_bridge as pult_bruecke  # noqa: E402

SERVERS = {
    "1.6": "Midi-Bridge:cypherdj-pult:hand (capture)",
    "1.0": "Midi-Bridge:cypherdj-pult:(capture_0) hand",   # as a 24.04 server shows the bridge's first port
}


@pytest.mark.parametrize("server", SERVERS)
def test_hand_is_linked_whatever_the_server_calls_the_port(monkeypatch, server):
    links, lines = [], []

    def pw_link(argv, **kw):
        assert argv[0] == "pw-link"
        there = argv[1:] == [SERVERS[server], "cypherdj-kern:hand_in"]
        if there:
            links.append(argv[1])
        return SimpleNamespace(returncode=0 if there else 1)

    monkeypatch.setattr(hand_link.subprocess, "run", pw_link)
    monkeypatch.setattr(pult_bruecke, "log", lambda *a: lines.append(" ".join(map(str, a))))
    bridge = SimpleNamespace(lock=threading.Lock(), seq=SimpleNamespace(connect_from=lambda *a: False, connect_to=lambda *a: False),
                             p_hand=0, p_apc_ein=2, p_apc_aus=3)
    pult_bruecke.Bruecke.verbinden(bridge)
    assert links == [SERVERS[server]]
    assert lines == [f"linked {SERVERS[server]} -> cypherdj-kern:hand_in"]


LISTING = {
    "1.6": """Midi-Bridge:cypherdj-pult:hand (capture)
  |-> cypherdj-kern:hand_in
Midi-Bridge:cypherdj-pult:led (playback)
  |<- cypherdj-kern:hand_led
Midi-Bridge:LPD8: MIDI 1 (capture)
  |-> cypherdj-kern:midi_ein_1
cypherdj-kern:hand_led
  |-> Midi-Bridge:cypherdj-pult:led (playback)
cypherdj-kern:hand_in
  |<- Midi-Bridge:cypherdj-pult:hand (capture)
cypherdj-kern:midi_ein_1
  |<- Midi-Bridge:LPD8: MIDI 1 (capture)
""",
    "1.0": """Midi-Bridge:cypherdj-pult:(capture_0) hand
  |-> cypherdj-kern:hand_in
cypherdj-kern:hand_led
  |-> Midi-Bridge:cypherdj-pult:(playback_1) led
""",
}
CABLES = {
    "1.6": [("Midi-Bridge:cypherdj-pult:hand (capture)", "cypherdj-kern:hand_in"), ("cypherdj-kern:hand_led", "Midi-Bridge:cypherdj-pult:led (playback)")],
    "1.0": [("Midi-Bridge:cypherdj-pult:(capture_0) hand", "cypherdj-kern:hand_in"), ("cypherdj-kern:hand_led", "Midi-Bridge:cypherdj-pult:(playback_1) led")],
}


@pytest.mark.parametrize("server", LISTING)
def test_unplug_takes_the_cables_of_the_bridge_off_and_no_other(monkeypatch, server):
    off = []

    def pw_link(argv, **kw):
        if argv[1] == "-d":
            off.append(tuple(argv[2:]))
        return SimpleNamespace(returncode=0, stdout=LISTING[server] if argv[1] == "-l" else "")

    monkeypatch.setattr(hand_link.subprocess, "run", pw_link)
    hand_link.unplug()
    assert off == CABLES[server]


@pytest.mark.parametrize("error", [FileNotFoundError(), subprocess.TimeoutExpired("pw-link", 2)])
def test_unplug_without_a_sound_server_that_answers_holds_nothing_up(monkeypatch, error):
    def pw_link(argv, **kw):
        raise error

    monkeypatch.setattr(hand_link.subprocess, "run", pw_link)
    hand_link.unplug()


def test_the_stop_of_the_unit_takes_the_cables_off_and_ends_the_bridge(monkeypatch):
    steps = []

    class Bridge:
        seq, stop = SimpleNamespace(id=128), threading.Event()

        def lauf(self):
            signal.raise_signal(signal.SIGTERM)
            steps.append("ran on")

    def leave(code):
        steps.append(code)
        raise SystemExit(code)

    monkeypatch.setattr(sys, "argv", ["pult_bridge.py"])
    monkeypatch.setattr(pult_bruecke, "Bruecke", lambda monitor: Bridge())
    monkeypatch.setattr(pult_bruecke.device_access, "wait_for_sequencer", lambda make, log: make())   # a machine without /dev/snd/seq waits for it for ever
    monkeypatch.setattr(pult_bruecke, "log", lambda *a: None)
    monkeypatch.setattr(pult_bruecke.alsa_seq, "echte_geraete_erlaubt", lambda: True)
    monkeypatch.setattr(pult_bruecke.belegung, "schreibe", lambda *a: None)
    monkeypatch.setattr(pult_bruecke.hand_link, "unplug", lambda: steps.append("cables off"))
    monkeypatch.setattr(pult_bruecke.os, "_exit", leave)
    before = signal.getsignal(signal.SIGTERM)
    try:
        with pytest.raises(SystemExit):
            pult_bruecke.main()
    finally:
        signal.signal(signal.SIGTERM, before)
    assert steps[:2] == ["cables off", 0] and "ran on" not in steps
