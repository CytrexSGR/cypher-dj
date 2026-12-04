#!/usr/bin/env python3
"""Builds the Cypher FDN reverb device `fx-fdn` around the `fdn` block (open feedback delay network, eight modulated lines), with its panel.

Run after changing the tables:  python3 build_fdn.py   (writes demos/ and paneele/, deterministic).
The block is a stereo sum point with its own dry/wet `mix` (0 passes the input through bit-exactly), so the graph is the block plus six knobs.
"""
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe

HIER = pathlib.Path(__file__).parent


def fdn():
    namen = {1: "Mix", 2: "Decay", 3: "Size", 4: "Damp", 5: "Mod", 6: "Predelay"}
    kn = [{"id": "ein", "art": "eingang"},
          regler(1, "mix", min=0, max=1, mitte=0.3),
          regler(2, "decay", min=0.1, max=60, log=1, mitte=3),
          regler(3, "size", min=0.25, max=4, log=1, mitte=1),
          regler(4, "damp", min=500, max=20000, log=1, mitte=6000),
          regler(5, "mod", min=0, max=1, mitte=0.3),
          regler(6, "predelay", min=0, max=500, mitte=20),
          {"id": "aus", "art": "ausgang"},
          {"id": "f", "art": "fdn"}]
    kt = [{"von": "ein.l", "nach": "f.l"}, {"von": "ein.r", "nach": "f.r"},
          {"von": "mix.aus", "nach": "f.mix"}, {"von": "decay.aus", "nach": "f.decay"}, {"von": "size.aus", "nach": "f.groesse"},
          {"von": "damp.aus", "nach": "f.hoch"}, {"von": "mod.aus", "nach": "f.mod"}, {"von": "predelay.aus", "nach": "f.pre"},
          {"von": "f.l", "nach": "aus.l"}, {"von": "f.r", "nach": "aus.r"}]
    p = panel("fx-fdn", "Cypher FDN", [["raum", "outsec"]], [
        {"id": "raum", "title": "ROOM", "cols": 3, "controls": [
            knob("decay", "Decay", 2, "raw", unit="s"), knob("size", "Size", 3, "raw", einheitlos=True), knob("damp", "Damp", 4, "hz"),
            knob("mod", "Mod", 5, "percent"), knob("predelay", "Predelay", 6, "ms")]},
        {"id": "outsec", "title": "OUT", "cols": 1, "controls": [knob("mix", "Mix", 1, "percent")]},
    ])
    return graph("fx-fdn", namen, kn, kt), p


GERAETE = {"fx-fdn": fdn}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
