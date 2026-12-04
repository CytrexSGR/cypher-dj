#!/usr/bin/env python3
"""Builds the Cypher MultiTap device on the Baukasten block `multitap` (appended after takt), with its front panel: `fx-multitap`.

One `multitap` node between the effect input and output; every knob is a `regler` node on one input of the block, so the tap count,
length, spread, taper, feedback and mix move while playing (the block glides the tap times and fades taps in and out, so nothing clicks).
The node's own `mix` input is the dry/wet mix: out = dry + Mix * wet, with the wet signal at unity power for any tap count.
Run after changing the tables:  python3 build_multitap.py   (writes demos/ and paneele/, deterministic).
"""
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe

HIER = pathlib.Path(__file__).parent


def multitap():
    """Knob 0.5 is the node's default for Taps (8), Spread and Taper (0) and Mix (0.5); Length 0.5 = 400 ms, Feedback 0.5 = 25 %.
    Width stays at the node's default (1: taps alternate hard left and right)."""
    namen = {1: "Taps", 2: "Length", 3: "Spread", 4: "Taper", 5: "Feedback", 6: "Mix"}
    kn = [{"id": "ein", "art": "eingang"},
          regler(1, "taps", min=1, max=64, log=1, mitte=8), regler(2, "laenge", min=10, max=2000, log=1, mitte=400),
          regler(3, "spread", min=-1, max=1), regler(4, "taper", min=-1, max=1),
          regler(5, "fb", min=0, max=0.95, mitte=0.25), regler(6, "mix", min=0, max=1),
          {"id": "q", "art": "multitap", "max": 2000}, {"id": "aus", "art": "ausgang"}]
    kt = [{"von": "ein.l", "nach": "q.l"}, {"von": "ein.r", "nach": "q.r"},
          {"von": "taps.aus", "nach": "q.taps"}, {"von": "laenge.aus", "nach": "q.laenge"}, {"von": "spread.aus", "nach": "q.spread"},
          {"von": "taper.aus", "nach": "q.taper"}, {"von": "fb.aus", "nach": "q.fb"}, {"von": "mix.aus", "nach": "q.mix"},
          {"von": "q.l", "nach": "aus.l"}, {"von": "q.r", "nach": "aus.r"}]
    p = panel("fx-multitap", "Cypher MultiTap", [["taps", "shape", "outsec"]], [
        {"id": "taps", "title": "TAPS", "cols": 2, "controls": [knob("taps", "Taps", 1, "raw", einheitlos=True), knob("laenge", "Length", 2, "ms")]},
        {"id": "shape", "title": "SHAPE", "cols": 2, "controls": [
         knob("spread", "Spread", 3, "raw", einheitlos=True), knob("taper", "Taper", 4, "raw", einheitlos=True)]},
        {"id": "outsec", "title": "OUT", "cols": 2, "controls": [knob("fb", "Feedback", 5, "percent"), knob("mix", "Mix", 6, "percent")]},
    ])
    return graph("fx-multitap", namen, kn, kt), p


GERAETE = {"fx-multitap": multitap}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
