#!/usr/bin/env python3
"""Builds the Cypher reverse delay device `fx-rueckwaerts` around the `rueckwaerts` block (two backward read heads under raised-cosine windows,
feedback of the reversed output), with its panel.

Run after changing the tables:  python3 build_rueckwaerts.py   (writes demos/ and paneele/, deterministic).
The block is a stereo sum point with its own dry/wet `mix` (0 passes the input through bit-exactly), so the graph is the block plus three knobs.
"""
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe

HIER = pathlib.Path(__file__).parent


def rueckwaerts():
    namen = {1: "Time", 2: "Feedback", 3: "Mix"}
    kn = [{"id": "ein", "art": "eingang"},
          regler(1, "time", min=20, max=4000, log=1, mitte=500),
          regler(2, "feedback", min=0, max=0.95, mitte=0.3),
          regler(3, "mix", min=0, max=1, mitte=0.5),
          {"id": "aus", "art": "ausgang"},
          {"id": "r", "art": "rueckwaerts"}]
    kt = [{"von": "ein.l", "nach": "r.l"}, {"von": "ein.r", "nach": "r.r"},
          {"von": "time.aus", "nach": "r.zeit"}, {"von": "feedback.aus", "nach": "r.fb"}, {"von": "mix.aus", "nach": "r.mix"},
          {"von": "r.l", "nach": "aus.l"}, {"von": "r.r", "nach": "aus.r"}]
    p = panel("fx-rueckwaerts", "Cypher Reverse", [["umkehr", "outsec"]], [
        {"id": "umkehr", "title": "REVERSE", "cols": 2, "controls": [knob("time", "Time", 1, "ms"), knob("feedback", "Feedback", 2, "percent")]},
        {"id": "outsec", "title": "OUT", "cols": 1, "controls": [knob("mix", "Mix", 3, "percent")]},
    ])
    return graph("fx-rueckwaerts", namen, kn, kt), p


GERAETE = {"fx-rueckwaerts": rueckwaerts}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
