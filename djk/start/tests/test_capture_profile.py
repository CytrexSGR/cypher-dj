"""The capture profile of the card the master sits on (spec 2026-12-23, plan slice 1): profiles.py --capture and the block of djk-start that
calls it, against a fake pactl (and a fake systemctl) first on PATH. No card is touched."""
import json
import os
import re
import stat
import subprocess
import sys
from pathlib import Path

HIER = Path(__file__).resolve().parent
PROFIL = HIER.parent / "profiles.py"
DJK_START = HIER.parent / "djk-start"

CARD = "alsa_card.usb-Maker_Box_0001-00"
SINK = "alsa_output.usb-Maker_Box_0001-00.analog-surround-40"
DESC = "Box Analog Surround 4.0"
OUT = "output:analog-surround-40"
BOTH = "output:analog-surround-40+input:multichannel-input"

FAKE_PACTL = """#!/usr/bin/env python3
import json, os, sys
p = os.environ["FAKE_STATE"]
s = json.load(open(p))
a = sys.argv[1:]
sinks = s["sinks"].get(s["cards"][0]["active_profile"], [])
if a == ["--format=json", "list", "cards"]:
    print(json.dumps(s["cards"]))
elif a == ["list", "short", "sinks"]:
    for i, (name, _desc, state) in enumerate(sinks):
        print(f"{i}\\t{name}\\tPipeWire\\ts32le 4ch 48000Hz\\t{state}")
elif a == ["--format=json", "list", "sinks"]:
    print(json.dumps([{"name": n, "description": d, "state": st} for n, d, st in sinks]))
elif a[:1] == ["set-card-profile"]:
    s["calls"].append(a[1:])
    s["cards"][0]["active_profile"] = a[2]
    json.dump(s, open(p, "w"))
else:
    sys.exit(1)
"""


def state(active=OUT, profiles=None, after=((SINK, DESC, "SUSPENDED"),), before_state="SUSPENDED"):
    if profiles is None:
        profiles = {OUT: {"priority": 1200, "available": True}, BOTH: {"priority": 1201, "available": True}, "pro-audio": {"priority": 1, "available": True}}
    return {"cards": [{"name": CARD, "active_profile": active, "profiles": profiles}],
            "sinks": {OUT: [[SINK, DESC, before_state]], BOTH: [list(x) for x in after]}, "calls": []}


FAKE_SYSTEMCTL = """#!/bin/sh
for u in $FAKE_UNITS; do for p in "$@"; do case "$u" in $p) echo "$u loaded active running";; esac; done; done
"""


def fakes(tmp_path, st, units=()):
    bindir = tmp_path / "bin"
    bindir.mkdir(exist_ok=True)
    (bindir / "pactl").write_text(FAKE_PACTL)
    (bindir / "systemctl").write_text(FAKE_SYSTEMCTL)
    for f in bindir.iterdir():
        f.chmod(f.stat().st_mode | stat.S_IXUSR)
    (tmp_path / "state.json").write_text(json.dumps(st))
    env = {k: v for k, v in os.environ.items() if not k.startswith("DJK_")}
    return {**env, "PATH": f"{bindir}{os.pathsep}{env['PATH']}", "FAKE_STATE": str(tmp_path / "state.json"), "FAKE_UNITS": " ".join(units)}


def after(tmp_path):
    s = json.loads((tmp_path / "state.json").read_text())
    return s["cards"][0]["active_profile"], s["calls"]


def capture(tmp_path, st, sink=SINK):
    env = fakes(tmp_path, st)
    return subprocess.run([sys.executable, str(PROFIL), "--capture", "--senke", sink, "--warte", "0.5"], capture_output=True, text=True, env=env, timeout=30)


def test_the_capture_profile_is_added_and_the_output_keeps_its_name(tmp_path):
    r = capture(tmp_path, state())
    assert r.returncode == 0, r.stdout + r.stderr
    assert after(tmp_path) == (BOTH, [[CARD, BOTH]])
    assert "inputs on" in r.stdout


def test_a_running_output_is_left_alone(tmp_path):
    r = capture(tmp_path, state(before_state="RUNNING"))
    assert r.returncode == 0
    assert after(tmp_path) == (OUT, [])
    assert "playing" in r.stdout


def test_without_a_matching_profile_nothing_happens(tmp_path):
    for profiles in ({OUT: {"priority": 1, "available": True}},
                     {OUT: {"priority": 1, "available": True}, BOTH: {"priority": 2, "available": False}},
                     {OUT: {"priority": 1, "available": True}, "output:analog-stereo+input:multichannel-input": {"priority": 2, "available": True}}):
        r = capture(tmp_path, state(profiles=profiles))
        assert (r.returncode, after(tmp_path)) == (0, (OUT, [])), profiles


def test_a_card_that_already_records_keeps_its_profile(tmp_path):
    st = state(active=f"{OUT}+input:analog-stereo")
    st["sinks"][f"{OUT}+input:analog-stereo"] = [[SINK, DESC, "SUSPENDED"]]
    r = capture(tmp_path, st)
    assert (r.returncode, after(tmp_path)[1]) == (0, [])


def test_the_old_profile_comes_back_when_the_output_is_gone(tmp_path):
    r = capture(tmp_path, state(after=()))
    assert r.returncode == 3
    assert after(tmp_path) == (OUT, [[CARD, BOTH], [CARD, OUT]])


def test_the_old_profile_comes_back_when_the_output_is_renamed(tmp_path):
    r = capture(tmp_path, state(after=((SINK, "Box Analog Surround 4.0 + Multichannel", "SUSPENDED"),)))
    assert r.returncode == 3
    assert after(tmp_path) == (OUT, [[CARD, BOTH], [CARD, OUT]])


def test_an_output_that_is_no_card_is_ignored(tmp_path):
    r = capture(tmp_path, state(), sink="cypher_stumm")
    assert (r.returncode, after(tmp_path)[1]) == (0, [])


def block():
    """The lines of djk-start between its capture profile markers."""
    m = re.search(r"^# >>> capture profile.*?^# <<< capture profile$", DJK_START.read_text(), re.S | re.M)
    assert m, "djk-start has no capture profile block"
    return m.group(0)


def start(tmp_path, instance="", master=f"{SINK}:playback_F", units=()):
    env = fakes(tmp_path, state(), units=units)
    script = f"set -euo pipefail\nI='{instance}'; MASTER='{master}'; HIER='{HIER.parent}'\n{block()}\necho reached-end\n"
    r = subprocess.run(["bash", "-c", script], capture_output=True, text=True, env=env, timeout=30)
    assert r.returncode == 0 and "reached-end" in r.stdout, r.stdout + r.stderr
    return after(tmp_path)[1]


def test_djk_start_switches_only_for_the_studio_on_a_card_without_a_running_core(tmp_path):
    assert start(tmp_path) == [[CARD, BOTH]]
    assert start(tmp_path, instance="c") == [], "a test instance touches no card"
    assert start(tmp_path, units=["cypherdj-kern.service"]) == [], "a running core: never"
    assert start(tmp_path, units=["cypherdj-kern-f.service"]) == [], "a test instance on the same sound server: never"
    private = [f"djk-private-sound-f-{x}.service" for x in ("pipewire", "session")]
    assert start(tmp_path, units=["cypherdj-kern-f.service", *private]) == [[CARD, BOTH]], "a test instance with its own sound server hears nothing of it"
    assert start(tmp_path, units=["cypherdj-kern-f.service", "cypherdj-kern-e.service", *private]) == [], "e has no sound server of its own"
    assert start(tmp_path, master="cypher_stumm:playback_F") == [], "the silent sink is no card"


def test_the_repair_of_a_missing_output_asks_the_same_question():
    text = DJK_START.read_text()
    assert "core_on_this_sound_server || NEU=--neustart-erlaubt" in text
    assert text.count("'cypherdj-kern*.service'") == 1, "one place decides which cores count"


def test_djk_start_calls_it_before_the_output_ports_are_checked():
    text = DJK_START.read_text()
    assert text.index("# >>> capture profile") < text.index('for z in "${ZIELE[@]}"; do\n  # A real ALSA output')
    assert text.index("djk-start: busy, nothing started") < text.index("# >>> capture profile"), "a refused start changes nothing"
