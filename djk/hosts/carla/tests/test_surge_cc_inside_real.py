"""Strand H (2), Carla side: a MIDI CC of the Surge CC table must not trigger a default action of CARLA either (it has some of its own:
CC 7 volume, CC 8 balance, CC 2 dry/wet, ...). Against a REAL Carla engine with Surge XT (helper carla_innenwerte.py: the engine of instrument_host.py with its
Steuerung and the CC table): per CC, sent on MIDI channel 1 at 0, 127 and 64, the seven internal Carla parameters stay as they are and of all
Surge parameters exactly the mapped one moves. Own client names, a private JACK MIDI source connected to that engine only; both are ended at the end."""
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from host_control import CC_ZEILEN  # noqa: E402

HIER = Path(__file__).resolve().parent
LV2_PFAD = Path.home() / ".local/lib/cypherdj/lv2"
NAME = "rh-cc-innen"
BEREICHE = json.loads((HIER.parent / "surge_bereiche.json").read_text())["parameter"]
pytestmark = [pytest.mark.skipif(not (LV2_PFAD / "Surge XT.lv2").is_dir(), reason="Surge XT LV2 not installed"),
              pytest.mark.skipif(shutil.which("pw-jack") is None, reason="needs pw-jack")]


@pytest.fixture(scope="module")
def innen():
    wirt = subprocess.Popen(["pw-jack", sys.executable, str(HIER / "carla_innenwerte.py"), NAME, str(LV2_PFAD)],
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    sender = None
    try:
        assert wirt.stdout.readline().strip() == "ok", wirt.stderr.read()[-800:]
        sender = subprocess.Popen(["pw-jack", sys.executable, str(HIER / "jack_midi_send.py"), f"{NAME}-cc", f"{NAME}:events-in"],
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        assert sender.stdout.readline().strip() == "ok", "the private MIDI source could not connect to the engine"

        def cc(nr, wert, kanal=1):
            sender.stdin.write(f"cc {nr} {wert} {kanal}\n")
            sender.stdin.flush()
            assert sender.stdout.readline().strip() == "ok"
            time.sleep(0.3)

        def dump():
            wirt.stdin.write("dump\n")
            wirt.stdin.flush()
            return json.loads(wirt.stdout.readline())

        yield cc, dump
    finally:
        for p in (sender, wirt):
            if p is None:
                continue
            p.stdin.close()
            try:
                p.wait(10)
            except subprocess.TimeoutExpired:
                p.kill()
                p.wait()


@pytest.mark.parametrize("zeile", CC_ZEILEN, ids=lambda z: f"cc{z['cc']}-{z['param']}")
def test_carla_takes_no_default_action_on_a_cc_of_the_table(innen, zeile):
    cc, dump = innen
    index = str(BEREICHE[zeile["param"]]["index"])
    for wert in (0, 127, 64):
        vorher = dump()
        cc(zeile["cc"], wert)
        nachher = dump()
        assert nachher["intern"] == vorher["intern"], (zeile["cc"], wert, vorher["intern"], nachher["intern"])
        bewegt = {k for k in vorher["param"] if vorher["param"][k] != nachher["param"][k]}
        assert bewegt <= {index}, (zeile["cc"], wert, bewegt)
    assert dump()["param"][index] == pytest.approx(64 / 127, abs=0.01), "the mapped parameter did not follow the CC at all"
