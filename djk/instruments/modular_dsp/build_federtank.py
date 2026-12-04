#!/usr/bin/env python3
"""Builds the Cypher Federtank device on the Baukasten block `feder` (appended after takt), with its front panel: `fx-federtank`.

One `feder` node between the effect input and output; every knob is a `regler` node on one input of the block, so mix, decay, tension,
spring count and damping move while playing (the block glides the transit time and fades springs in and out, so nothing clicks).
The node's own `mix` input is the dry/wet mix: out = dry + Mix * wet. The tank keeps only about -8 dB of its input power, so the node sets `nass` 2.6 (+8.3 dB):
at the default Mix 0.3 the wet is about -10 dB against the dry, in the range of the other reverbs (before: -18.4 dB). The graph `fx-federhall` (impulse response emulation) is a separate device.
Run after changing the tables:  python3 build_federtank.py   (writes demos/ and paneele/, deterministic).
"""
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe

HIER = pathlib.Path(__file__).parent


def federtank():
    """Knob 0.5 is the node's default for Mix (0.3), Decay (2 s), Tension (0.5), Springs (2) and Damp (5000 Hz)."""
    namen = {1: "Mix", 2: "Decay", 3: "Tension", 4: "Springs", 5: "Damp"}
    kn = [{"id": "ein", "art": "eingang"},
          regler(1, "mix", min=0, max=1, mitte=0.3), regler(2, "decay", min=0.2, max=10, log=1, mitte=2),
          regler(3, "spannung", min=0, max=1), regler(4, "federn", min=1, max=3),
          regler(5, "hoch", min=1000, max=12000, log=1, mitte=5000),
          {"id": "q", "art": "feder", "nass": 2.6}, {"id": "aus", "art": "ausgang"}]
    kt = [{"von": "ein.l", "nach": "q.l"}, {"von": "ein.r", "nach": "q.r"},
          {"von": "mix.aus", "nach": "q.mix"}, {"von": "decay.aus", "nach": "q.decay"}, {"von": "spannung.aus", "nach": "q.spannung"},
          {"von": "federn.aus", "nach": "q.federn"}, {"von": "hoch.aus", "nach": "q.hoch"},
          {"von": "q.l", "nach": "aus.l"}, {"von": "q.r", "nach": "aus.r"}]
    p = panel("fx-federtank", "Cypher Federtank", [["tank", "spring"]], [
        {"id": "tank", "title": "TANK", "cols": 2, "controls": [knob("mix", "Mix", 1, "percent"), knob("decay", "Decay", 2, "raw", unit="s")]},
        {"id": "spring", "title": "SPRING", "cols": 3, "controls": [
         knob("spannung", "Tension", 3, "raw", einheitlos=True), knob("federn", "Springs", 4, "raw", einheitlos=True),
                                                                    knob("hoch", "Damp", 5, "hz")]},
    ])
    return graph("fx-federtank", namen, kn, kt), p


GERAETE = {"fx-federtank": federtank}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
