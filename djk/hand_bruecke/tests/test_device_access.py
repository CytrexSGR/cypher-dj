# The bridge with no controller, with one it may not open, with one plugged in later, and without an ALSA sequencer. The whole bridge runs in a
# child process whose USB devices, ALSA client, page server and pw-link are stand-ins: nothing real is opened, asked or linked.
import os
import subprocess
import sys
from pathlib import Path
from unittest.mock import MagicMock

import pytest

BRIDGE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BRIDGE))

import alsa_seq  # noqa: E402

HARNESS = r'''
import errno, sys, threading, time, types, urllib.error, urllib.request

def no_page(*a, **k):
    raise urllib.error.URLError("no page server in this test")
urllib.request.urlopen = no_page

sys.path.insert(0, sys.argv[1])
scenario = sys.argv[2]
import alsa_seq, nidrv

opens = []

class Client:
    def __init__(self, name):
        opens.append(name)
        if scenario == "no-sequencer" and len(opens) <= 3:
            raise alsa_seq.SequencerUnavailable("snd_seq_open failed")
        self.id = 128
    def port_out(self, name): return 0
    def port_in(self, name): return 1
    def send(self, port, data): return True
    def receive(self): return []
    def connect_from(self, port, source): return False
    def connect_to(self, port, dest): return False
    def connect_to_state(self, port, dest): return None
    def close(self): pass
alsa_seq.Client = Client

start = time.monotonic()
claims = []

def find_ni(product_id=None):
    if scenario in ("none", "no-sequencer") or scenario == "later" and time.monotonic() - start < 0.5:
        return None
    return {"path": "/dev/bus/usb/009/%03d" % (product_id % 200), "name": "9-9", "sysfs": "/nowhere", "pid": product_id}
nidrv.find_ni = find_ni

def refuse(self, dev, iface, *a, **k):
    claims.append((dev["pid"], iface))
    if scenario == "busy":
        raise RuntimeError("interface %d is busy" % iface)
    raise PermissionError(errno.EACCES, "Permission denied")
nidrv.UsbfsTransport.__init__ = refuse

import pult_bridge as pb
import s8_display as s8_anzeige
s8_anzeige.open_display = lambda dev: nidrv.UsbfsTransport(dev, 6)
pb.subprocess = types.SimpleNamespace(run=lambda *a, **k: types.SimpleNamespace(returncode=1))
# the device loops retry every 2 and 5 seconds: run their waits fifty times faster
pause = time.sleep
pb.time = types.SimpleNamespace(sleep=lambda s: pause(s / 50 if s >= 1 else s), monotonic=time.monotonic, strftime=time.strftime)

if scenario == "no-sequencer":
    # the node is not accessible at first (a session without a seat): alsa-lib is not asked then, it would print its own error every time
    node = sys.argv[3]
    pb.device_access.SEQUENCER = node
    pb.device_access.SEQUENCER_PAUSE_S = 0.02
    threading.Timer(0.3, lambda: (print("OPENS-BEFORE-ACCESS", len(opens), flush=True), open(node, "w").close())).start()
    pb.Bruecke.lauf = lambda self: print("RUNNING", flush=True)
    sys.argv = ["pult_bridge.py"]
    pb.main()
else:
    b = pb.Bruecke()
    threading.Timer(1.5, b.stop.set).start()
    b.lauf()
    pause(0.2)
print("CLAIMS", len(claims), sorted(set(claims)), flush=True)
'''


def run(tmp_path, scenario):
    env = {k: v for k, v in os.environ.items() if not k.startswith("CYPHERDJ_")}
    env.update(HOME=str(tmp_path), CYPHERDJ_SEITE="http://127.0.0.1:9")
    r = subprocess.run([sys.executable, "-c", HARNESS, str(BRIDGE), scenario, str(tmp_path / "seq")], env=env, capture_output=True, text=True, timeout=60, check=False)
    assert r.returncode == 0, r.stderr
    claims = int(next(z for z in r.stdout.splitlines() if z.startswith("CLAIMS")).split()[1])
    return [z for z in r.stderr.splitlines() if z.strip()], claims, r.stdout


def about_devices(lines):
    return [z for z in lines if "page server" not in z]


def test_without_any_controller_the_bridge_stays_up_and_says_nothing(tmp_path):
    lines, claims, _ = run(tmp_path, "none")
    # the test has no page server: that is said once; nothing about any device
    assert len([z for z in lines if "page server" in z]) <= 1
    assert [z for z in lines if "page server" not in z] == []
    assert claims == 0


def test_a_controller_without_access_gives_one_line_each_and_is_tried_again(tmp_path):
    lines, claims, _ = run(tmp_path, "refused")
    lines = about_devices(lines)
    assert claims > 10, "the bridge keeps trying, so access that comes later is picked up"
    assert len(lines) == 2, lines
    s8, mk2 = sorted(lines, key=lambda z: "MK2" in z)
    assert "S8: plugged in but not accessible" in s8 and "replug it, or log out and in" in s8
    assert "MK2: plugged in but not accessible" in mk2


def test_a_controller_another_program_holds_is_reported_once(tmp_path):
    lines, claims, _ = run(tmp_path, "busy")
    lines = about_devices(lines)
    assert claims > 10
    assert len(lines) == 3, lines   # S8 controls, S8 screens, MK2: three interfaces
    assert all("cannot claim" in z and "another program" in z for z in lines), lines


def test_a_controller_plugged_in_later_is_picked_up_without_a_restart(tmp_path):
    lines, claims, _ = run(tmp_path, "later")
    lines = about_devices(lines)
    assert claims > 0 and len(lines) == 2, (claims, lines)


def test_without_an_alsa_sequencer_the_bridge_waits_and_says_it_once(tmp_path):
    lines, _, out = run(tmp_path, "no-sequencer")
    assert "RUNNING" in out, "it went on once the sequencer opened"
    assert "OPENS-BEFORE-ACCESS 0" in out, out
    assert not any("Permission denied" in z for z in lines), "the package checks fail on that in the journal"
    assert sum("sequencer" in z for z in lines) == 1, lines
    assert any("cypherdj-pult up" in z for z in lines), lines


def test_the_client_names_a_missing_sequencer(monkeypatch):
    monkeypatch.delenv("CYPHERDJ_INSTANZ", raising=False)
    lib = MagicMock()
    lib.snd_seq_open.return_value = -13
    monkeypatch.setattr(alsa_seq, "_lib", lib)
    with pytest.raises(alsa_seq.SequencerUnavailable):
        alsa_seq.Client("cypherdj-pult")
