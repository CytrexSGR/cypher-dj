"""Strand C of the stream filter spec against a REAL Surge XT host: MIDI CC 74 moves a_filter1_cutoff over -60..70 st and CC 71
a_filter1_resonance over 0..1, from host start and after a patch load, and `fahre` still works next to it (last writer wins;
a running ramp wins until it ends). Also D6: the status file reports the mapping, `ist` and a fahre without `von` read the value a CC
set (the host value, not the cache), and the Aktiv-Klang backup keeps the last non-CC value of the two parameters.
Starts one private instrument_host.py with its own JACK client names (not connected to the studio) and a private JACK MIDI source that is
connected to that host's events-in only; both are terminated at the end. Values are read back from the plugin state
(`zustand`), i.e. from Surge itself."""
import base64
import json
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import surge_sound as klang  # noqa: E402
from host_control import CC_ZEILEN, entnormiert, sende  # noqa: E402

HIER = Path(__file__).resolve().parent
WIRT = HIER.parent / "instrument_host.py"
SENDER = HIER / "jack_midi_send.py"
LV2_PFAD = Path.home() / ".local/lib/cypherdj/lv2"
SURGE = "https://surge-synthesizer.github.io/lv2/surge-xt"
NAME = "rh-cc-echt"  # strand H: its own client name, never a studio name
pytestmark = [pytest.mark.skipif(not (LV2_PFAD / "Surge XT.lv2").is_dir(), reason="Surge XT LV2 not installed"),
              pytest.mark.skipif(shutil.which("pw-jack") is None, reason="needs pw-jack")]
CUTOFF, RESO = "a_filter1_cutoff", "a_filter1_resonance"


def stehe(prozess):
    if prozess.poll() is None:
        prozess.terminate()
    try:
        prozess.wait(10)
    except subprocess.TimeoutExpired:
        prozess.kill()
        prozess.wait()


class Aufbau:
    def __init__(self, sock, sender, status, aktiv):
        self.sock, self.sender, self.status, self.aktiv = sock, sender, status, aktiv

    def ist(self, name):
        r = sende(self.sock, {"befehl": "ist", "namen": [name]})
        assert r["ok"], r
        return r["werte"][name]

    def cc(self, nr, wert, kanal=1):
        self.sender.stdin.write(f"cc {nr} {wert} {kanal}\n")
        self.sender.stdin.flush()
        assert self.sender.stdout.readline().strip() == "ok"
        time.sleep(0.35)  # a few JACK cycles plus the host loop

    def surge(self, name):
        """The value Surge itself holds (patch XML in the plugin state), not the host's cache."""
        r = sende(self.sock, {"befehl": "zustand"})
        assert r["ok"], r
        w = dict(klang.werte(klang.xml_aus_patch(base64.b64decode(r["patch_b64"])), f"^{name}$"))
        return float(re.search(r'value="([^"]*)"', w[name]).group(1))

    def alle(self):
        """Every named parameter value and every macro of the plugin state: a CC that Surge answers with a default action of its own
        would show up as a change somewhere in here."""
        r = sende(self.sock, {"befehl": "zustand"})
        assert r["ok"], r
        xml = klang.xml_aus_patch(base64.b64decode(r["patch_b64"]))
        d = {n: v for n, v in re.findall(r'<([A-Za-z0-9_]+) type="\d+" value="([^"]*)"', xml)}
        d.update({f"makro_{i}": v for i, v in re.findall(r'<entry i="(\d+)" bipolar="\d" v="([^"]*)"', xml)})
        return d

    def fxp(self, pfad, werte):
        patch = base64.b64decode(sende(self.sock, {"befehl": "zustand"})["patch_b64"])
        xml = klang.setze(klang.xml_aus_patch(patch), werte)
        pfad.write_bytes(klang.fxp_bauen(klang.patch_mit_xml(patch, xml), "CC Probe"))
        return pfad


@pytest.fixture(scope="module")
def aufbau(tmp_path_factory):
    t = tmp_path_factory.mktemp("cc")
    status, sock = t / "w.json", str(t / "w.sock")
    wirt = subprocess.Popen(["pw-jack", sys.executable, str(WIRT), "--name", NAME, "--lv2", SURGE, "--sock", sock,
                             "--status", str(status), "--aktiv", str(t / "aktiv.fxp")], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    sender = None
    try:
        for _ in range(120):
            if status.exists() and json.loads(status.read_text()).get("bereit"):
                break
            assert wirt.poll() is None, wirt.stdout.read().decode()[-800:]
            time.sleep(0.25)
        sender = subprocess.Popen(["pw-jack", sys.executable, str(SENDER), f"{NAME}-cc", f"{NAME}:events-in"],
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        assert sender.stdout.readline().strip() == "ok", "the private MIDI source could not connect to the host"
        yield Aufbau(sock, sender, status, t / "aktiv.fxp"), t
    finally:
        if sender is not None:
            sender.stdin.close()
            stehe(sender)
        stehe(wirt)


def pruefe_cc(a):
    for wert, cutoff in ((0, -60.0), (64, -60 + 130 * 64 / 127), (127, 70.0)):
        a.cc(74, wert)
        assert a.surge(CUTOFF) == pytest.approx(cutoff, abs=0.1), (wert, a.surge(CUTOFF))
    for wert, reso in ((0, 0.0), (64, 64 / 127), (127, 1.0)):
        a.cc(71, wert)
        assert a.surge(RESO) == pytest.approx(reso, abs=0.005), (wert, a.surge(RESO))


def test_cc_74_and_71_move_cutoff_and_resonance_over_the_full_range(aufbau):
    pruefe_cc(aufbau[0])


def test_the_mapping_holds_after_a_patch_load(aufbau):
    a, t = aufbau
    fxp = a.fxp(t / "k.fxp", {CUTOFF: "12.0", RESO: "0.3"})
    assert sende(a.sock, {"befehl": "lade", "pfad": str(fxp)})["ok"]
    time.sleep(0.5)  # Surge applies a restored state in its audio thread
    assert a.surge(CUTOFF) == pytest.approx(12.0, abs=0.1)  # the load itself reaches Surge
    pruefe_cc(a)


def test_fahre_still_works_next_to_the_mapping_last_writer_wins(aufbau):
    a = aufbau[0]
    a.cc(74, 127)
    assert sende(a.sock, {"befehl": "fahre", "name": CUTOFF, "bis": 20.0, "dauer": 0})["ok"]
    time.sleep(0.3)
    assert a.surge(CUTOFF) == pytest.approx(20.0, abs=0.1)  # fahre after the CC wins
    a.cc(74, 0)
    assert a.surge(CUTOFF) == pytest.approx(-60.0, abs=0.1)  # the CC after fahre wins
    assert sende(a.sock, {"befehl": "fahre", "name": CUTOFF, "bis": -10.0, "dauer": 0})["ok"]
    time.sleep(0.3)
    assert a.surge(CUTOFF) == pytest.approx(-10.0, abs=0.1)


def test_the_status_file_reports_the_mapping(aufbau):
    st = json.loads(aufbau[0].status.read_text())
    assert st["cc_zuordnung"] == {str(z["cc"]): z["param"] for z in CC_ZEILEN}  # every row of surge_cc.json, not only 74 and 71
    assert not [f for f in st["fehler"] if f.startswith("cc_zuordnung:")]


def test_ist_and_a_fahre_without_von_follow_the_value_a_cc_set(aufbau):
    a = aufbau[0]
    assert sende(a.sock, {"befehl": "fahre", "name": CUTOFF, "bis": -10.0, "dauer": 0})["ok"]
    time.sleep(0.3)
    assert a.ist(CUTOFF) == pytest.approx(-10.0, abs=0.5)
    a.cc(74, 127)
    assert a.ist(CUTOFF) == pytest.approx(70.0, abs=0.5)  # the CC value, not the cached -10 of the fahre
    a.cc(74, 0)
    assert sende(a.sock, {"befehl": "fahre", "name": CUTOFF, "bis": 60.0, "dauer": 3.0})["ok"]
    time.sleep(0.4)
    assert a.surge(CUTOFF) < -30.0  # the ramp started at the CC's -60 (from the cached -10 it would be above -20 by now)
    a.cc(74, 127)  # a CC during the ramp: the ramp rewrites its value every tick and wins until it ends
    assert a.surge(CUTOFF) < 20.0
    time.sleep(3.0)  # the ramp ends
    assert a.surge(CUTOFF) == pytest.approx(60.0, abs=0.5)
    a.cc(74, 0)
    assert a.surge(CUTOFF) == pytest.approx(-60.0, abs=0.1)  # over: the CC stands


def test_the_aktiv_klang_keeps_the_last_non_cc_value(aufbau):
    a, t = aufbau
    fxp = a.fxp(t / "k2.fxp", {CUTOFF: "12.0", RESO: "0.3"})
    assert sende(a.sock, {"befehl": "lade", "pfad": str(fxp)})["ok"]
    time.sleep(0.5)
    a.cc(74, 127)
    a.cc(71, 127)  # the live state now holds 70 and 1.0
    assert sende(a.sock, {"befehl": "fahre", "name": RESO, "bis": 0.6, "dauer": 0})["ok"]  # a ramp end schedules the backup
    a.cc(71, 127)
    time.sleep(1.0)
    xml = klang.xml_aus_patch(klang.fxp_lesen(a.aktiv.read_bytes()))
    wert = lambda n: float(re.search(r'value="([^"]*)"', dict(klang.werte(xml, f"^{n}$"))[n]).group(1))  # noqa: E731
    assert wert(CUTOFF) == pytest.approx(12.0, abs=0.1) and wert(RESO) == pytest.approx(0.6, abs=0.01)


PARAMETER = json.loads((Path(__file__).resolve().parent.parent / "surge_bereiche.json").read_text())["parameter"]


def geaendert(vorher, nachher):
    return {k for k in vorher if vorher[k] != nachher[k]}


@pytest.mark.parametrize("zeile", CC_ZEILEN, ids=lambda z: f"cc{z['cc']}-{z['param']}")
def test_every_cc_moves_exactly_its_parameter_and_triggers_no_default_action(aufbau, zeile):
    """Strand H (2): per CC of surge_cc.json, sent on MIDI channel 1 at 0, 127 and 64: the mapped parameter reaches the end of its range
    (or the matching point inside it) and NOTHING else in the plugin state moves, no other parameter and no macro (no Surge default
    action). The same CC on channel 2 changes nothing at all (Carla applies a mapped control to channel 1 only, Surge has no default
    action of its own for it): on channel 2 only Surge could react."""
    a, cc, name = aufbau[0], zeile["cc"], zeile["param"]
    punkte = PARAMETER[name]["punkte"]
    for kanal in (2,):
        for wert in (127, 0):
            vorher = a.alle()
            a.cc(cc, wert, kanal)
            assert geaendert(vorher, a.alle()) == set(), (cc, wert, kanal)
    for wert, norm in ((0, 0.0), (127, 1.0), (64, 64 / 127)):
        vorher = a.alle()
        a.cc(cc, wert, 1)
        nachher = a.alle()
        erwartet = entnormiert(punkte, norm)
        assert float(nachher[name]) == pytest.approx(erwartet, abs=0.01 * (punkte[-1] - punkte[0])), (cc, name, wert)
        assert geaendert(vorher, nachher) <= {name}, (cc, wert, geaendert(vorher, nachher) - {name})
