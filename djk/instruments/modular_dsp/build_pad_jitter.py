#!/usr/bin/env python3
"""Builds the device `pad-jitter`: the `juno-pad` graph with the `jitter` block in the pitch bus and in the amplitude path.

Pitch: every oscillator of the pad (saw, pulse, sub) reads the note frequency times `jit.ratio`, a 1/f drift of +-`Pitch depth` cents.
Amplitude: the amplitude envelope is multiplied by `jit.gain`, a 1/f drift of +-`Amp depth` dB. Both curves are slow wander with small
flutter on top, seeded and different for every voice, so the chord never sits perfectly still and no two voices drift in step.
The knobs 1..8 are the ones of `juno-pad` (the pad family convention); knobs 9..11 are new. The knob `Velocity` of the
velocity law (velocity_law.py) comes after them, so it is taken off the juno-pad first and put on again at the end.

Run:  python3 build_pad_jitter.py   (writes demos/pad-jitter.json and paneele/pad-jitter.json, deterministic).
"""
import json
from pathlib import Path

import build_velocity as bau_velocity

HIER = Path(__file__).resolve().parent
NAME = "pad-jitter"


def graph():
    g = bau_velocity.strip_graph(json.loads((HIER / "demos" / "juno-pad.json").read_text()))
    g["name"] = NAME
    g["regler_namen"].update({"9": "Jitter rate", "10": "Pitch depth", "11": "Amp depth"})
    g["knoten"] += [
        {"id": "k_jrate", "art": "regler", "nr": 9, "min": 0.05, "max": 8.0, "log": 1},
        {"id": "k_jct", "art": "regler", "nr": 10, "min": 0, "max": 40},
        {"id": "k_jdb", "art": "regler", "nr": 11, "min": 0, "max": 3},
        {"id": "jit", "art": "jitter", "saat": 11},
        {"id": "jit_hz", "art": "mul"},
        {"id": "jit_amp", "art": "mul"},
    ]
    kanten = []
    for e in g["kanten"]:
        if e["von"] == "mr_in.aus" and e["nach"] in ("saege.hz", "puls.hz", "sub_ton.hz"):
            e = {"von": "jit_hz.aus", "nach": e["nach"]}
        elif e == {"von": "env.aus", "nach": "vca.b"}:
            e = {"von": "jit_amp.aus", "nach": "vca.b"}
        kanten.append(e)
    kanten += [
        {"von": "mr_in.aus", "nach": "jit_hz.a"}, {"von": "jit.ratio", "nach": "jit_hz.b"},
        {"von": "env.aus", "nach": "jit_amp.a"}, {"von": "jit.gain", "nach": "jit_amp.b"},
        {"von": "k_jrate.aus", "nach": "jit.rate"}, {"von": "k_jct.aus", "nach": "jit.ct"}, {"von": "k_jdb.aus", "nach": "jit.db"},
    ]
    g["kanten"] = kanten
    return bau_velocity.with_law(g, bau_velocity.STAGES["juno-pad"])[0]


def paneel():
    p = json.loads((HIER / "paneele" / "juno-pad.json").read_text())
    bau_velocity.panel_remove(p)
    p["geraet"]["graph"] = NAME
    p["title"] = "Jitter Pad"
    p["layout"]["rows"] = [["osc", "filter", "env", "fx", "jitter"]]
    p["sections"].append({"id": "jitter", "title": "JITTER", "cols": 3, "controls": [
        {"id": "jr", "type": "knob", "label": "Rate", "bind": {"param": "k9"}, "format": "hz", "default": 0.5},
        {"id": "jc", "type": "knob", "label": "Pitch depth", "bind": {"param": "k10"}, "format": "raw", "unit": "ct", "default": 0.5},
        {"id": "jd", "type": "knob", "label": "Amp depth", "bind": {"param": "k11"}, "format": "db", "default": 0.5},
        {"id": "jn", "type": "label", "span": 3, "text": "1/f drift per voice: slow wander, small flutter; Rate is the fastest part"},
    ]})
    bau_velocity.panel_add(p, int(next(n for n, v in graph()["regler_namen"].items() if v == "Velocity")))
    return p


if __name__ == "__main__":
    (HIER / "demos" / f"{NAME}.json").write_text(json.dumps(graph(), indent=1) + "\n")
    (HIER / "paneele" / f"{NAME}.json").write_text(json.dumps(paneel(), indent=1) + "\n")
    print("wrote", NAME)
