#!/usr/bin/env python3
"""Builds the Cypher stereo width device `fx-breite` around the `pan` block (pan and mid/side width, stateless), with its panel.

Run after changing the tables:  python3 build_breite.py   (writes demos/ and paneele/, deterministic).
The block has no wet mix: Pan 0 with Width 1 (both knobs at 0.5) passes the input bit-exactly, so the graph is the block plus two knobs.
"""
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe

HIER = pathlib.Path(__file__).parent


def breite():
    namen = {1: "Pan", 2: "Width"}
    kn = [{"id": "ein", "art": "eingang"},
          regler(1, "pan", min=-1, max=1, mitte=0),
          regler(2, "width", min=0, max=2, mitte=1),
          {"id": "aus", "art": "ausgang"},
          {"id": "b", "art": "pan"}]
    kt = [{"von": "ein.l", "nach": "b.l"}, {"von": "ein.r", "nach": "b.r"},
          {"von": "pan.aus", "nach": "b.pan"}, {"von": "width.aus", "nach": "b.breite"},
          {"von": "b.l", "nach": "aus.l"}, {"von": "b.r", "nach": "aus.r"}]
    p = panel("fx-breite", "Cypher Width", [["stereo"]], [
        {"id": "stereo", "title": "STEREO", "cols": 2, "controls": [
         knob("pan", "Pan", 1, "raw", einheitlos=True), knob("width", "Width", 2, "raw", einheitlos=True)]},
    ])
    return graph("fx-breite", namen, kn, kt), p


GERAETE = {"fx-breite": breite}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
